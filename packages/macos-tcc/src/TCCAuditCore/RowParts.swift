/// Extracted display name and toggle presence from an `AXRow` subtree.
internal struct RowParts {
  internal let name: String
  internal let toggleState: PaneToggleState
  internal let hasToggle: Bool
}
