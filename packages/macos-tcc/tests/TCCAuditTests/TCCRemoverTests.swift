import Foundation
import TCCAuditCore
import Testing

/// Unit tests for fail-closed pane-removal orchestration in `TCCRemover`.
internal struct TCCRemoverTests {
  private struct RemovalResult {
    let outcome: TCCRemovalOutcome
    let pressedButtons: [String]
    let pressedTarget: (TCCPane, PaneRow)?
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
    unavailableAt: Set<Int> = [],
    pane: TCCPane = .developerTool,
    name: String = "stale-bin",
    selectResult: Bool = true,
    hasRemoveButton: Bool = true,
    pressResult: Bool = true,
    dryRun: Bool = false,
  ) -> RemovalResult {
    let process = FakePaneProcess(
      titles: titles,
      rowSnapshots: rowSnapshots,
      selectResult: selectResult,
      hasRemoveButton: hasRemoveButton,
      pressResult: pressResult,
    )
    process.unavailableAt = unavailableAt
    let clock = VirtualClock()
    let outcome = TCCRemover.removeAndVerify(
      process: process,
      pane: pane,
      name: name,
      dryRun: dryRun,
      timings: Self.timings,
      clock: clock.clock,
    )
    return RemovalResult(
      outcome: outcome,
      pressedButtons: process.pressedButtons,
      pressedTarget: process.pressedTarget,
    )
  }

  @Test("dry-run selects unique row without pressing Remove")
  internal func dryRunSelection() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let selected = PaneRow(id: 0, name: row.name, toggleState: .allowed, selected: true)
    let result = Self.runRemoval(
      titles: ["Developer Tools"], rowSnapshots: [[row], [selected]], dryRun: true,
    )
    #expect(result.outcome == .selection(selected))
    #expect(result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("Matching unknown toggle states never authorize removal")
  internal func matchingUnknownStates() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .unknown, selected: true)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[row], [row], []])
    #expect(
      result.outcome == .rowsUnavailable(pane: .developerTool, name: row.name, pressed: false))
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

  @Test("pending removal requires the original unique selection and permission state")
  internal func changedSelectionCancelsRemoval() {
    let target = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    let selected = PaneRow(id: 0, name: target.name, toggleState: .allowed, selected: true)
    let other = PaneRow(id: 1, name: "other", toggleState: .allowed, selected: true)
    let changed = PaneRow(id: 0, name: target.name, toggleState: .denied, selected: true)
    let duplicate = PaneRow(id: 1, name: target.name, toggleState: .allowed, selected: false)
    for pending in [
      [target, other], [selected, other], [target], [changed], [selected, duplicate], [],
    ] {
      for dryRun in [true, false] {
        let result = Self.runRemoval(
          titles: ["Developer Tools"], rowSnapshots: [[target], pending], dryRun: dryRun,
        )
        #expect(result.outcome == .selectFailed(pane: .developerTool, name: target.name))
        #expect(result.pressedButtons.isEmpty)
      }
    }
  }

  @Test("removal verifies disappearance across polls while pane stays visible")
  internal func removalVerifiesDisappearance() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let initial = PaneRow(id: 0, name: row.name, toggleState: .allowed, selected: false)
    let result = Self.runRemoval(
      titles: ["Developer Tools"], rowSnapshots: [[initial], [row], [row], []],
    )
    #expect(result.pressedTarget?.0 == .developerTool)
    #expect(result.pressedTarget?.1 == initial)
    #expect(result.outcome == .removed(pane: .developerTool, name: "stale-bin"))
    #expect(result.outcome.isHandled)
    #expect(result.pressedButtons == ["Remove"])
  }

  @Test("Transient absence or interrupted confirmation never establishes removal")
  internal func transientAbsence() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let present = [row]
    let restored = Self.runRemoval(
      titles: ["Developer Tools"],
      rowSnapshots: [present, present, [], present],
    )
    #expect(restored.outcome == .stillPresent(pane: .developerTool, name: row.name))
    let interrupted = Self.runRemoval(
      titles: ["Developer Tools"],
      rowSnapshots: [present, present, present, [], [], []],
      unavailableAt: [4],
    )
    #expect(
      interrupted.outcome == .rowsUnavailable(pane: .developerTool, name: row.name, pressed: true))
  }

  @Test("pane switch after Remove press produces Unverified rather than false Removed")
  internal func paneSwitchProducesUnverified() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let result = Self.runRemoval(
      titles: Array(repeating: "Developer Tools", count: 4) + ["Privacy & Security"],
      rowSnapshots: [[row], [row], []],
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

  @Test("incomplete reads cannot establish absence or uniqueness")
  internal func incompleteSnapshots() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let titles = ["Developer Tools"]
    let before = Self.runRemoval(titles: titles, rowSnapshots: [[]], unavailableAt: [0])
    #expect(before.pressedButtons.isEmpty)
    #expect(
      before.outcome == .rowsUnavailable(pane: .developerTool, name: row.name, pressed: false))
    let pending = Self.runRemoval(titles: titles, rowSnapshots: [[row], []], unavailableAt: [1])
    #expect(pending.pressedButtons.isEmpty)
    #expect(
      pending.outcome == .rowsUnavailable(pane: .developerTool, name: row.name, pressed: false))
    let after = Self.runRemoval(
      titles: titles,
      rowSnapshots: [[row], [row], []],
      unavailableAt: [2],
    )
    #expect(after.outcome == .rowsUnavailable(pane: .developerTool, name: row.name, pressed: true))
    let recovered = Self.runRemoval(
      titles: titles,
      rowSnapshots: [[row], [row], [], [row]],
      unavailableAt: [2],
    )
    #expect(recovered.outcome == .stillPresent(pane: .developerTool, name: row.name))
  }

  @Test("row remaining through auth timeout returns StillPresent")
  internal func timeoutReturnsStillPresent() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[row]])
    #expect(result.outcome == .stillPresent(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
  }

  @Test("missing row returns NotFound without pressing Remove")
  internal func missingRowReturnsNotFound() {
    let otherRow = PaneRow(id: 0, name: "other-bin", toggleState: .allowed, selected: true)
    let result = Self.runRemoval(titles: ["Developer Tools"], rowSnapshots: [[otherRow]])
    #expect(result.outcome == .notFound(pane: .developerTool, name: "stale-bin"))
    #expect(!result.outcome.isHandled)
    #expect(result.pressedButtons.isEmpty)
  }

  @Test("failed selection returns SelectFailed without pressing Remove")
  internal func failedSelectionReturnsSelectFailed() {
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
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
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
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
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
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
    let row = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: true)
    let result = Self.runRemoval(
      titles: ["Developer Tools", "Developer Tools", "Accessibility"],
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
