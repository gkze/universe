import Foundation

/// Fail-closed orchestrator for pane-driven TCC row selection and removal.
///
/// Every step verifies that System Settings is still displaying the requested
/// pane before touching or interpreting any row, preventing cross-pane clicks
/// or false disappearance confirmations.
public enum TCCRemover {
  private enum Observation: Equatable {
    case absent([String])
    case present
    case unavailable
  }

  /// Default button label pressed in System Settings privacy panes.
  public static let removeButtonTitle = "Remove"

  /// Waits for System Settings to display the expected privacy pane title.
  ///
  /// - Parameters:
  ///   - process: Live or fake System Settings AX process.
  ///   - pane: Expected privacy pane.
  ///   - timings: Wait timeout and poll-interval configuration.
  ///   - clock: Clock and sleep hooks.
  /// - Returns: The last observed AX pane title.
  public static func waitForPane(
    process: any TCCPaneProcess,
    pane: TCCPane,
    timings: TCCRemovalTimings = .standard,
    clock: TCCClock = .system,
  ) -> String {
    let expected = pane.label
    let deadline = clock.now() + timings.paneTimeout
    var observed = process.paneTitle()
    while observed != expected, clock.now() < deadline {
      clock.sleep(timings.paneInterval)
      observed = process.paneTitle()
    }
    return observed
  }

  /// Finds a uniquely-named row in `pane` and selects it via AX.
  ///
  /// - Parameters:
  ///   - process: Live or fake System Settings AX process.
  ///   - pane: Expected privacy pane.
  ///   - name: Exact visible row display name.
  ///   - timings: Wait timeout and poll-interval configuration.
  ///   - clock: Clock and sleep hooks.
  /// - Returns: `.selection` on unique selection, or a fail-closed error
  ///   outcome.
  public static func select(
    process: any TCCPaneProcess,
    pane: TCCPane,
    name: String,
    timings: TCCRemovalTimings = .standard,
    clock: TCCClock = .system,
  ) -> TCCRemovalOutcome {
    let observed = waitForPane(process: process, pane: pane, timings: timings, clock: clock)
    guard observed == pane.label else {
      return .wrongPane(pane: pane, observed: observed)
    }

    let deadline = clock.now() + timings.paneTimeout
    var snapshot = try? process.rows()
    while snapshot == nil, clock.now() < deadline {
      clock.sleep(timings.paneInterval)
      let current = process.paneTitle()
      guard current == pane.label else {
        return .wrongPane(pane: pane, observed: current)
      }
      snapshot = try? process.rows()
    }
    guard let rows = snapshot else {
      return .rowsUnavailable(pane: pane, name: name, pressed: false)
    }
    let matches = rows.filter { $0.name == name }
    if matches.isEmpty {
      return .notFound(pane: pane, name: name)
    }
    if matches.count > 1 {
      return .refused(pane: pane, name: name, occurrences: matches.count)
    }

    let row = matches[0]
    guard row.toggleState != .unknown else {
      return .rowsUnavailable(pane: pane, name: name, pressed: false)
    }
    let current = process.paneTitle()
    guard current == pane.label else {
      return .wrongPane(pane: pane, observed: current)
    }
    guard process.select(row: row) else {
      return .selectFailed(pane: pane, name: name)
    }
    return .selection(row)
  }

  /// Selects a row and presses `"Remove"` unless `dryRun` is `true`.
  ///
  /// - Parameters:
  ///   - process: Live or fake System Settings AX process.
  ///   - pane: Expected privacy pane.
  ///   - name: Exact visible row display name.
  ///   - dryRun: When `true`, verifies selection without pressing `"Remove"`.
  ///   - timings: Wait timeout and poll-interval configuration.
  ///   - clock: Clock and sleep hooks.
  /// - Returns: `.selection` (dry-run), `.pressed`, or a fail-closed outcome.
  public static func remove(
    process: any TCCPaneProcess,
    pane: TCCPane,
    name: String,
    dryRun: Bool = false,
    timings: TCCRemovalTimings = .standard,
    clock: TCCClock = .system,
  ) -> TCCRemovalOutcome {
    let selected = select(
      process: process,
      pane: pane,
      name: name,
      timings: timings,
      clock: clock,
    )
    guard case .selection(let target) = selected else {
      return selected
    }

    let press =
      dryRun
      ? nil
      : process.removalAction(
        named: removeButtonTitle, pane: pane, row: target,
      )
    if let problem = postSelectionPaneProblem(
      process: process,
      pane: pane,
      name: name,
      pressed: false,
    ) {
      return problem
    }
    guard let rows = try? process.rows() else {
      return .rowsUnavailable(pane: pane, name: name, pressed: false)
    }
    let expected = PaneRow(
      id: target.id, name: target.name, toggleState: target.toggleState, selected: true,
    )
    guard rows.filter({ $0.selected || $0.name == name }) == [expected] else {
      return .selectFailed(pane: pane, name: name)
    }
    if dryRun {
      return .selection(expected)
    }
    guard let press else {
      return .removeButtonMissing(pane: pane, name: name)
    }
    guard press() else {
      return .pressFailed(pane: pane, name: name)
    }
    return .pressed(pane: pane, name: name)
  }

  /// Selects, presses `"Remove"`, and polls until the row disappears while the
  /// expected pane stays visible.
  ///
  /// - Parameters:
  ///   - process: Live or fake System Settings AX process.
  ///   - pane: Expected privacy pane.
  ///   - name: Exact visible row display name.
  ///   - dryRun: When `true`, verifies selection without pressing `"Remove"`.
  ///   - timings: Wait timeout and poll-interval configuration.
  ///   - clock: Clock and sleep hooks.
  /// - Returns: Final verified removal outcome.
  public static func removeAndVerify(
    process: any TCCPaneProcess,
    pane: TCCPane,
    name: String,
    dryRun: Bool = false,
    timings: TCCRemovalTimings = .standard,
    clock: TCCClock = .system,
  ) -> TCCRemovalOutcome {
    let outcome = remove(
      process: process,
      pane: pane,
      name: name,
      dryRun: dryRun,
      timings: timings,
      clock: clock,
    )
    guard case .pressed = outcome else {
      return outcome
    }

    func paneProblem() -> TCCRemovalOutcome? {
      postSelectionPaneProblem(process: process, pane: pane, name: name, pressed: true)
    }
    let deadline = clock.now() + timings.authTimeout
    var previous = Observation.unavailable
    while clock.now() < deadline {
      clock.sleep(timings.pollInterval)
      if let problem = paneProblem() {
        return problem
      }
      guard let rows = try? process.rows() else {
        previous = .unavailable
        continue
      }
      if !rows.contains(where: { $0.name == name }) {
        if let problem = paneProblem() {
          return problem
        }
        let remaining = rows.map(\.name).sorted()
        if previous == .absent(remaining) {
          return .removed(pane: pane, name: name)
        }
        previous = .absent(remaining)
      } else {
        previous = .present
      }
    }

    if let problem = paneProblem() {
      return problem
    }
    if previous != .present {
      return .rowsUnavailable(pane: pane, name: name, pressed: true)
    }
    return .stillPresent(pane: pane, name: name)
  }

  private static func postSelectionPaneProblem(
    process: any TCCPaneProcess,
    pane: TCCPane,
    name: String,
    pressed: Bool,
  ) -> TCCRemovalOutcome? {
    let observed = process.paneTitle()
    guard observed == pane.label else {
      return .unverified(pane: pane, name: name, observed: observed, pressed: pressed)
    }
    return nil
  }
}
