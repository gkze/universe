/// Actionable dead-path candidate ready for System Settings pane removal.
public struct ActionableDeadPath: Equatable, Hashable, Sendable {
  /// The stale path entry.
  public let entry: TCCEntry
  /// Unique display name shown in the System Settings pane.
  public let name: String

  /// Creates an actionable dead-path target.
  ///
  /// - Parameters:
  ///   - entry: The stale path entry.
  ///   - name: Unique display name shown in the System Settings pane.
  public init(entry: TCCEntry, name: String) {
    self.entry = entry
    self.name = name
  }
}
