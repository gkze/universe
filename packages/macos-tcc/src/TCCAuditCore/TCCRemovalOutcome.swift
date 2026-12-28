/// Result of attempting to select or remove one TCC row through System
/// Settings.
public enum TCCRemovalOutcome: Equatable, Sendable {
  /// No row matched the requested display name.
  case notFound(pane: TCCPane, name: String)
  /// `"Remove"` was pressed; awaiting user Touch ID/password authentication.
  case pressed(pane: TCCPane, name: String)
  /// `AXPress` on `"Remove"` failed.
  case pressFailed(pane: TCCPane, name: String)
  /// Multiple rows share the display name; automated targeting refused.
  case refused(pane: TCCPane, name: String, occurrences: Int)
  /// No `"Remove"` button appeared after selection.
  case removeButtonMissing(pane: TCCPane, name: String)
  /// The row disappeared while the expected pane stayed visible.
  case removed(pane: TCCPane, name: String)
  /// Accessibility could not enumerate the rows reliably.
  case rowsUnavailable(pane: TCCPane, name: String, pressed: Bool)
  /// Row was found uniquely, but `AXSelected` did not stick.
  case selectFailed(pane: TCCPane, name: String)
  /// The row was found uniquely and selected in dry-run mode; nothing removed.
  case selection(PaneRow)
  /// The row remained after the authentication window (prompt cancelled or
  /// timed out).
  case stillPresent(pane: TCCPane, name: String)
  /// The expected pane was lost after selection, so removal cannot be verified.
  case unverified(pane: TCCPane, name: String, observed: String, pressed: Bool)
  /// System Settings displayed a different pane than requested; aborted
  /// fail-closed.
  case wrongPane(pane: TCCPane, observed: String)

  /// Whether this outcome represents a completed operation (`selection` or
  /// `removed`).
  public var isHandled: Bool {
    switch self {
    case .removed, .selection:
      true

    default:
      false
    }
  }

  /// Stable PascalCase outcome identifier matching the `tcctool` JSON contract.
  public var outcomeName: String {
    switch self {
    case .notFound:
      "NotFound"

    case .pressFailed:
      "PressFailed"

    case .pressed:
      "Pressed"

    case .refused:
      "Refused"

    case .removeButtonMissing:
      "RemoveButtonMissing"

    case .removed:
      "Removed"

    case .rowsUnavailable:
      "RowsUnavailable"

    case .selectFailed:
      "SelectFailed"

    case .selection:
      "Selection"

    case .stillPresent:
      "StillPresent"

    case .unverified:
      "Unverified"

    case .wrongPane:
      "WrongPane"
    }
  }
}
