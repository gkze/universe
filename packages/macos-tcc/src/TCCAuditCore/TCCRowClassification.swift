/// Outcome of decoding one raw SQLite `access` row without throwing.
public enum TCCRowClassification: Equatable, Sendable {
  /// A decoded entry known to this audit model.
  case known(TCCEntry)
  /// A non-conforming or unknown row preserved for diagnostics.
  case unrecognized(TCCUnrecognizedEntry)
}
