/// One toggle-backed application row in a System Settings privacy pane.
public struct PaneRow: Equatable, Hashable, Sendable {
  /// Stable index within the snapshot returned by `rows()`.
  public let id: Int
  /// Visible row display name (from `AXStaticText.AXValue`).
  public let name: String
  /// Current toggle state (`allowed`, `denied`, or `unknown`).
  public let toggleState: PaneToggleState
  /// Whether this row is currently selected (`AXSelected`).
  public let selected: Bool

  /// Creates a pane row value.
  ///
  /// - Parameters:
  ///   - id: Snapshot index identifying this row.
  ///   - name: Visible row display name.
  ///   - toggleState: Current toggle state read from the row's switch/checkbox.
  ///   - selected: Whether the row is currently selected.
  public init(id: Int, name: String, toggleState: PaneToggleState, selected: Bool) {
    self.id = id
    self.name = name
    self.toggleState = toggleState
    self.selected = selected
  }
}
