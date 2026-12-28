/// Protocol abstracting the live System Settings Accessibility surface.
///
/// Allows `TCCRemover` to be tested exhaustively with in-memory fakes without
/// touching the real System Settings application or raising Touch ID prompts.
public protocol TCCPaneProcess: AnyObject {
  /// Returns the currently visible privacy pane's AX title, or `""` if
  /// unreadable.
  func paneTitle() -> String
  /// Returns every toggle-backed application row currently visible in the pane.
  /// - Throws: An error if the snapshot is incomplete.
  func rows() throws -> [PaneRow]
  /// Selects a row previously returned by `rows()` and verifies selection
  /// stuck.
  func select(row: PaneRow) -> Bool
  /// Resolves the button and binds its action to the original row and pane.
  /// The caller refreshes the row snapshot before invoking the action.
  func removalAction(named title: String, pane: TCCPane, row: PaneRow) -> (() -> Bool)?
}
