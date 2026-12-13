import Darwin
import Foundation

internal struct Archive {
  internal enum Failure: LocalizedError {
    case unsafeDestination, overwriteRequired, invalidOutput

    internal var errorDescription: String? {
      switch self {
      case .unsafeDestination:
        "Archive destination must be a regular file, never a directory or symlink."

      case .overwriteRequired:
        "Archive already exists. Use --overwrite-archive to replace it."

      case .invalidOutput:
        "Archive writer produced no regular file."
      }
    }
  }

  internal let destination: URL
  internal let overwrite: Bool

  private func mode(of url: URL) throws -> mode_t? {
    var info = stat()
    if lstat(url.path, &info) == 0 {
      return info.st_mode & S_IFMT
    }
    if errno == ENOENT {
      return nil
    }
    throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
  }

  internal func validate() throws {
    guard let type = try mode(of: destination) else {
      return
    }
    guard type == S_IFREG else { throw Failure.unsafeDestination }
    guard overwrite else { throw Failure.overwriteRequired }
  }

  internal func publish(write: (URL) throws -> Void) throws {
    try validate()
    let parent = destination.deletingLastPathComponent()
    try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
    let scratch = parent.appendingPathComponent(".meerkat-\(UUID().uuidString)", isDirectory: true)
    guard mkdir(scratch.path, 0o700) == 0 else {
      throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
    let temporary = scratch.appendingPathComponent("archive.zip")
    defer {
      _ = unlink(temporary.path)
      _ = rmdir(scratch.path)
    }
    try write(temporary)
    guard try mode(of: temporary) == S_IFREG else { throw Failure.invalidOutput }
    try validate()
    // Exclusive publication also protects a file created after the last check.
    guard renamex_np(temporary.path, destination.path, overwrite ? 0 : UInt32(RENAME_EXCL)) == 0
    else {
      throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
  }
}
