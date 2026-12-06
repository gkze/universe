import Foundation

/// Typed SQLite failures raised while reading a TCC database.
public enum TCCDatabaseError: Error, Equatable, LocalizedError, Sendable {
  /// Opening the database read-only failed (commonly SIP / Full Disk Access).
  case openFailed(path: String, code: Int32, message: String)
  /// Preparing the `access` table query failed.
  case prepareFailed(code: Int32, message: String)
  /// Stepping through result rows failed unexpectedly.
  case stepFailed(code: Int32, message: String)

  /// Human-readable error message.
  public var errorDescription: String? {
    switch self {
    case .openFailed(let path, let code, let message):
      "failed to open \(path) read-only (sqlite \(code)): \(message)"

    case .prepareFailed(let code, let message):
      "failed to query access table (sqlite \(code)): \(message)"

    case .stepFailed(let code, let message):
      "failed while reading access rows (sqlite \(code)): \(message)"
    }
  }
}
