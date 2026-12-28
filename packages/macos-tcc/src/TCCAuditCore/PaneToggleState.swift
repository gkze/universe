/// Toggle state read from a System Settings privacy-pane row checkbox or
/// switch.
public enum PaneToggleState: Equatable, Hashable, Sendable {
  /// Toggle is enabled (allowed).
  case allowed
  /// Toggle is disabled (denied).
  case denied
  /// Row carries a toggle control, but its current value could not be read.
  case unknown
}
