import Foundation
import TCCAuditCore

internal final class FakePaneProcess: TCCPaneProcess {
  internal private(set) var didSelect = false
  internal var unavailableAt: Set<Int> = []
  internal private(set) var pressedTarget: (TCCPane, PaneRow)?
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

  internal func rows() throws -> [PaneRow] {
    guard !rowSnapshots.isEmpty else {
      return []
    }
    let index = min(rowsCursor, rowSnapshots.count - 1)
    rowsCursor += 1
    guard !unavailableAt.contains(index) else {
      throw CocoaError(.fileReadUnknown)
    }
    return rowSnapshots[index]
  }

  internal func select(row _: PaneRow) -> Bool {
    didSelect = true
    return selectResult
  }

  internal func removalAction(named title: String, pane: TCCPane, row: PaneRow) -> (() -> Bool)? {
    guard hasRemoveButton else {
      return nil
    }
    return { [self] in
      pressedButtons.append(title)
      pressedTarget = (pane, row)
      return pressResult
    }
  }

  deinit {
    // Nothing to release.
  }
}
