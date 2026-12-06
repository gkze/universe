import Foundation

/// An installed application bundle resolved from its `Info.plist`.
public struct AppBundle: Equatable, Hashable, Sendable {
  /// `CFBundleIdentifier` value.
  public let bundleID: String
  /// Display name (`CFBundleName`, `CFBundleDisplayName`, or `bundleID`).
  public let name: String
  /// Path to the `.app` directory.
  public let path: URL

  /// Creates an application bundle descriptor.
  ///
  /// - Parameters:
  ///   - bundleID: `CFBundleIdentifier` value.
  ///   - name: Human display name.
  ///   - path: Path to the `.app` directory.
  public init(bundleID: String, name: String, path: URL) {
    self.bundleID = bundleID
    self.name = name
    self.path = path
  }
}
