/// Protocol abstracting the live System Settings Accessibility surface.
///
/// Allows `TCCRemover` to be tested exhaustively with in-memory fakes without
/// touching the real System Settings application or raising Touch ID prompts.
public protocol TCCPaneProcess: AnyObject {
  /// Returns the currently visible privacy pane's AX title, or `""` if unreadable.
  func paneTitle() -> String
  /// Returns every toggle-backed application row currently visible in the pane.
  func rows() -> [PaneRow]
  /// Selects a row previously returned by `rows()` and verifies selection stuck.
  func select(row: PaneRow) -> Bool
  /// Returns whether an `AXButton` with `title` currently exists in the pane.
  func hasButton(named title: String) -> Bool
  /// Performs `AXPress` on the `AXButton` with `title`.
  func pressButton(named title: String) -> Bool
}
