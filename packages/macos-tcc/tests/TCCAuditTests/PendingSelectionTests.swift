import TCCAuditCore
import Testing

internal struct PendingSelectionTests {
  @Test("only an unchanged unique selection authorizes a press after a refresh")
  internal func refreshedRows() {
    let original = PaneRow(id: 0, name: "stale-bin", toggleState: .allowed, selected: false)
    for id in [0, 1] {
      for selected in [false, true] {
        for duplicate in [false, true] {
          let target = PaneRow(
            id: id,
            name: original.name,
            toggleState: .allowed,
            selected: selected,
          )
          let neighbor = PaneRow(
            id: 1 - id,
            name: duplicate ? original.name : "other",
            toggleState: .allowed,
            selected: false,
          )
          let pane = FakePaneProcess(
            titles: ["Developer Tools"],
            rowSnapshots: [[original], id == 0 ? [target, neighbor] : [neighbor, target]],
            selectResult: true,
            hasRemoveButton: true,
            pressResult: true,
          )
          _ = TCCRemover.remove(
            process: pane, pane: .developerTool, name: original.name, clock: VirtualClock().clock,
          )
          let authorized = id == 0 && selected && !duplicate
          #expect(pane.pressedButtons.count == (authorized ? 1 : 0))
        }
      }
    }
  }
}
