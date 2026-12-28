import Foundation

/// Typed failures raised while inspecting LaunchServices registrations.
public enum LaunchServicesError: Error, Equatable, LocalizedError, Sendable {
  /// `lsregister -dump` produced no bundle identifiers; refusing to classify
  /// apps as absent.
  case emptyDump
  /// The `lsregister` executable could not be launched.
  case launchFailed(path: String, message: String)
  /// `lsregister -dump` exited with a non-zero status.
  case nonZeroExit(status: Int32, stderr: String)

  /// Human-readable error message.
  public var errorDescription: String? {
    switch self {
    case .emptyDump:
      "lsregister -dump returned no bundle identifiers; refusing to classify installed apps as unregistered"

    case .launchFailed(let path, let message):
      "could not launch \(path): \(message)"

    case .nonZeroExit(let status, let stderr):
      if stderr.isEmpty {
        "lsregister -dump exited \(status)"
      } else {
        "lsregister -dump exited \(status): \(stderr)"
      }
    }
  }
}
