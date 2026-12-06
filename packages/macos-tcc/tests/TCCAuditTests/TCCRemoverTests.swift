import Foundation
import TCCAuditCore
import Testing

/// Unit tests for fail-closed pane-removal orchestration in `TCCRemover`.
internal struct TCCRemoverTests {
  internal final class FakePaneProcess: TCCPaneProcess {
    private var titles: [String]
    private var titleCursor = 0
    private var rowSnapshots: [[PaneRow]]
    private var rowsCursor = 0
    private var selectResult: Bool
    private var hasRemoveButton: Bool
    private var pressResult: Bool
    internal private(set) var pressedButtons: [String] = []

    internal init(
      titles: [String],
      rowSnapshots: [[PaneRow]],
      selectResult: Bool,
      hasRemoveButton: Bool,
      pressResult: Bool,
    ) {
      self.titles = titles
      self.rowSnapshots = rowSnapshots
      self.selectResult = selectResult
      self.hasRemoveButton = hasRemoveButton
      self.pressResult = pressResult
    }

    internal func paneTitle() -> String {
      guard !titles.isEmpty else {
        return ""
      }
      let index = min(titleCursor, titles.count - 1)
      titleCursor += 1
      return titles[index]
    }

    internal func rows() -> [PaneRow] {
      guard !rowSnapshots.isEmpty else {
        return []
      }
      let index = min(rowsCursor, rowSnapshots.count - 1)
      rowsCursor += 1
      return rowSnapshots[index]
    }

    internal func select(row _: PaneRow) -> Bool {
      selectResult
    }

    internal func hasButton(named title: String) -> Bool {
      title == TCCRemover.removeButtonTitle && hasRemoveButton
    }

    internal func pressButton(named title: String) -> Bool {
      pressedButtons.append(title)
      return pressResult
    }

    deinit {
      // Nothing to release.
    }
  }

  internal final class VirtualClock: @unchecked Sendable {
    private var elapsed: TimeInterval = 0

    internal var clock: TCCClock {
      TCCClock(
        now: { self.elapsed },
        sleep: { self.elapsed += $0 },
      )
    }

    deinit {
      // Nothing to release.
    }
  }

  private static let timings = TCCRemovalTimings(
    authTimeout: 2.0,
    pollInterval: 0.5,
    paneTimeout: 1.0,
    paneInterval: 0.5,
  )

  private static func runRemoval(
    titles: [String],
    rowSnapshots: [[PaneRow]],
    pane: TCCPane = .developerTool,
    name: String = "stale-bin",
    selectResult: Bool = true,
    hasRemoveButton: Bool = true,
    pressResult: Bool = true,
    dryRun: Bool = false,
  ) -> (outcome: TCCRemovalOutcome, pressedButtons: [String]) {
    let process = FakePaneProcess(
      titles: titles,
      rowSnapshots: rowSnapshots,
      selectResult: selectResult,
      hasRemoveButton: hasRemoveButton,
      pressResult: pressResult,
    )
    let clock = VirtualClock()
    let outcome = TCCRemover.removeAndVerify(
      process: process,
      pane: pane,
      name: name,
      dryRun: dryRun,
      timings: Self.timings,
      clock: clock.clock,
    )
    return (outcome, process.pressedButtons)
  }

  @Test("dry-run selects unique row without pressing Remove")
  internal func dryRunSelection() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[row]], dryRun: true)
    #expect(result.outcome == .selection(row))
    #expect(result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("wrong pane fails closed without touching rows")
  internal func wrongPaneFailsClosed() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(titles: ["Accessibility"], rowSnapshots: [[row]])
    #expect(result.outcome == .wrongPane(pane: .developerTool, observed: "Accessibility"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("duplicate row names are refused")
  internal func duplicateNamesRefused() {
    let rows = [
      PaneRow(id: 0, name: "dust", toggleState: .allowed, selected: false),
      PaneRow(id: 1, name: "dust", toggleState: .denied, selected: false),
    ]
    let result = Self.runRemoval(
      titles: ["Full Disk Access"],
      rowSnapshots: [rows],
      pane: .fullDiskAccess,
      name: "dust",
    )
    #expect(result.outcome == .refused(pane: .fullDiskAccess, name: "dust", occurrences: 2))
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("removal verifies disappearance across polls while pane stays visible")
  internal func removalVerifiesDisappearance() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[row], [row], []])
    #expect(result.outcome == .removed(pane: .developerTool, name: "stale-bin"))
    #expect(result.outcome.isHandled)
    #expect(result.pressedButtons == ["Remove"])
  }

  @Test("pane switch after Remove press produces Unverified rather than false Removed")
  internal func paneSwitchProducesUnverified() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools", "Developer Tools", "Developer Tools", "Privacy & Security"],
      rowSnapshots: [[row], []],
    )
    #expect(
      result.outcome
        == .unverified(
          pane: .developerTool,
          name: "stale-bin",
          observed: "Privacy & Security",
          pressed: true,
        )
    )
    #expect(!result.outcome.isHandled)
  }

  @Test("row remaining through auth timeout returns StillPresent")
  internal func timeoutReturnsStillPresent() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[row]])
    #expect(result.outcome == .stillPresent(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
  }

  @Test("missing row returns NotFound without pressing Remove")
  internal func missingRowReturnsNotFound() {
    let otherRow = PaneRow(id: 0, name: "other-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[otherRow]])
    #expect(result.outcome == .notFound(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("failed selection returns SelectFailed without pressing Remove")
  internal func failedSelectionReturnsSelectFailed() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools"],
      rowSnapshots: [[row]],
      selectResult: false,
    )
    #expect(result.outcome == .selectFailed(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("missing Remove button returns RemoveButtonMissing")
  internal func missingRemoveButtonReturnsRemoveButtonMissing() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools"],
      rowSnapshots: [[row]],
      hasRemoveButton: false,
    )
    #expect(result.outcome == .removeButtonMissing(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("failed Remove press returns PressFailed")
  internal func failedPressReturnsPressFailed() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools"],
      rowSnapshots: [[row]],
      pressResult: false,
    )
    #expect(result.outcome == .pressFailed(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons == ["Remove"])
  }

  @Test("pane switch before Remove press produces Unverified with pressed false")
  internal func paneSwitchBeforePressProducesUnverified() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools", "Accessibility"],
      rowSnapshots: [[row]],
    )
    #expect(
      result.outcome
        == .unverified(
          pane: .developerTool,
          name: "stale-bin",
          observed: "Accessibility",
          pressed: false,
        )
    )
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }
}
