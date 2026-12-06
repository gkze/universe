import Foundation

/// Failures raised while loading a `tcctool` policy configuration file.
public enum TCCPolicyError: Error, Equatable, LocalizedError, Sendable {
  /// The configuration file contains invalid JSON or an unexpected schema.
  case invalidJSON(path: String, message: String)
  /// An explicitly requested configuration file does not exist or cannot be read.
  case unreadable(path: String, message: String)

  /// Human-readable error message.
  public var errorDescription: String? {
    switch self {
    case .invalidJSON(let path, let message):
      "invalid tcctool config at \(path): \(message)"

    case .unreadable(let path, let message):
      "cannot read tcctool config at \(path): \(message)"
    }
  }
}
