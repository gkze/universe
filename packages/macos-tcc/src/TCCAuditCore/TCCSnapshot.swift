/// Complete read-only snapshot of the TCC `access` table.
public struct TCCSnapshot: Equatable, Sendable {
  /// Decoded entries known to this model.
  public let entries: [TCCEntry]
  /// Rows kept observable because their column types or enum values were
  /// unknown.
  public let unrecognized: [TCCUnrecognizedEntry]

  /// Creates a TCC snapshot.
  ///
  /// - Parameters:
  ///   - entries: Decoded entries known to this model.
  ///   - unrecognized: Non-conforming or unknown rows kept observable.
  public init(entries: [TCCEntry], unrecognized: [TCCUnrecognizedEntry]) {
    self.entries = entries
    self.unrecognized = unrecognized
  }
}
