import Darwin
import Foundation

extension FileManager {
  /// Keep assembly on the output volume.
  ///
  /// A crashed or concurrent assembly must never contribute its files.
  internal func makeBundleStagingDirectory(for app: URL) throws -> URL {
    let parent = app.deletingLastPathComponent()
    try createDirectory(at: parent, withIntermediateDirectories: true)
    let name = ".\(app.lastPathComponent).\(UUID().uuidString).staging"
    let staging = parent.appendingPathComponent(name)
    try createDirectory(at: staging, withIntermediateDirectories: false)
    return staging
  }

  /// A destination created during assembly must survive, even an empty directory or dangling link.
  internal func publishFreshAssembly(at staging: URL, to app: URL) throws {
    guard renamex_np(staging.path, app.path, UInt32(RENAME_EXCL)) == 0 else {
      throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
  }
}
