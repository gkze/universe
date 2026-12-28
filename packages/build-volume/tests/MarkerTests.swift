import Darwin
import Foundation
import Testing

@testable import Markers

internal struct MarkerTests {
  // Bundle(for:) requires a class token to locate the adjacent SwiftPM executable.
  // swiftlint:disable:next convenience_type
  private final class Locator {
    deinit {
      // Bundle lookup has no resources to release.
    }
  }

  private func withRoot(_ body: (Int32, URL) throws -> Void) throws {
    let manager = FileManager.default
    let url = URL(fileURLWithPath: "/private/tmp").appendingPathComponent(UUID().uuidString)
    try manager.createDirectory(at: url, withIntermediateDirectories: false)
    defer { try? manager.removeItem(at: url) }
    let root = open(url.path, O_DIRECTORY | O_RDONLY)
    try #require(root >= 0)
    defer { close(root) }
    try body(root, url)
  }

  @Test
  internal func restrictedMarkers() throws {
    try withRoot { root, url in
      let directory = url.appendingPathComponent(".fseventsd")
      try #require(mkdirat(root, ".fseventsd", 0o700) == 0)
      var info = stat()
      try #require(lstat(directory.path, &info) == 0)
      let inode = String(info.st_ino)
      let original = info.st_mode
      try Data().write(to: directory.appendingPathComponent("unrelated"))
      #expect(try !Markers.perform("inspect", root: root, argument: inode))
      #expect(try Markers.perform("events", root: root, argument: inode))
      #expect(try Markers.perform("inspect", root: root, argument: inode))
      try #require(lstat(directory.path, &info) == 0)
      #expect(info.st_mode == original)
      #expect(throws: Markers.Failure.self) {
        try Markers.perform("events", root: root, argument: "0")
      }
    }
  }

  @Test
  internal func redirects() throws {
    try withRoot { root, url in
      try #require(symlinkat(".", root, ".fseventsd") == 0)
      try #require(symlinkat("target", root, ".metadata_never_index") == 0)
      #expect(throws: Markers.Failure.self) {
        try Markers.perform("events", root: root, argument: "1")
      }
      #expect(throws: Markers.Failure.self) {
        try Markers.perform("metadata", root: root, argument: "")
      }
      #expect(!FileManager.default.fileExists(atPath: url.appendingPathComponent("target").path))
    }
  }

  @Test
  internal func existingContents() throws {
    try withRoot { root, url in
      let file = url.appendingPathComponent(".metadata_never_index")
      let original = Data("existing".utf8)
      try original.write(to: file)
      #expect(try Markers.perform("metadata", root: root, argument: ""))
      #expect(try Data(contentsOf: file) == original)
      #expect(try Markers.perform("events", root: root, argument: "absent"))
      #expect(
        FileManager.default.fileExists(atPath: url.appendingPathComponent(".fseventsd/no_log").path)
      )
    }
  }

  @Test
  internal func replacementAfterInspectionRequiresANewProbe() throws {
    try withRoot { root, url in
      try #require(mkdirat(root, ".fseventsd", 0o700) == 0)
      var info = stat()
      try #require(fstatat(root, ".fseventsd", &info, AT_SYMLINK_NOFOLLOW) == 0)
      let stale = String(info.st_ino)
      #expect(try !Markers.perform("inspect", root: root, argument: stale))
      try #require(renameat(root, ".fseventsd", root, "previous") == 0)
      try #require(mkdirat(root, ".fseventsd", 0o700) == 0)
      #expect(throws: Markers.Failure.self) {
        try Markers.perform("events", root: root, argument: stale)
      }
      for name in ["previous", ".fseventsd"] {
        #expect(
          try FileManager.default.contentsOfDirectory(atPath: url.appendingPathComponent(name).path)
            .isEmpty)
      }
      try #require(fstatat(root, ".fseventsd", &info, AT_SYMLINK_NOFOLLOW) == 0)
      for operation in ["events", "events", "inspect"] {
        #expect(try Markers.perform(operation, root: root, argument: String(info.st_ino)))
      }
    }
  }

  @Test
  internal func redirectedChild() throws {
    try withRoot { root, url in
      try #require(mkdirat(root, ".fseventsd", 0o700) == 0)
      try #require(symlinkat("../target", root, ".fseventsd/no_log") == 0)
      var info = stat()
      try #require(fstatat(root, ".fseventsd", &info, AT_SYMLINK_NOFOLLOW) == 0)
      for operation in ["inspect", "events"] {
        #expect(throws: Markers.Failure.self) {
          try Markers.perform(operation, root: root, argument: String(info.st_ino))
        }
      }
      #expect(!FileManager.default.fileExists(atPath: url.appendingPathComponent("target").path))
    }
  }

  @Test
  internal func replacedStagingDirectory() throws {
    try withRoot { root, url in
      try #require(mkdirat(root, "staged", 0o700) == 0)
      var info = stat()
      try #require(fstatat(root, "staged", &info, AT_SYMLINK_NOFOLLOW) == 0)
      try #require(renameat(root, "staged", root, "old") == 0)
      try #require(mkdirat(root, "staged", 0o700) == 0)
      #expect(throws: Markers.Failure.self) {
        try Markers.publish(root, name: "staged", inode: info.st_ino)
      }
      #expect(
        !FileManager.default.fileExists(atPath: url.appendingPathComponent("staged/no_log").path))
      #expect(
        !FileManager.default.fileExists(atPath: url.appendingPathComponent(".fseventsd").path))
    }
  }

  @Test
  internal func exclusivePublication() throws {
    try withRoot { root, url in
      try #require(mkdirat(root, ".fseventsd", 0o700) == 0)
      #expect(throws: Markers.Failure.self) {
        try Markers.perform("events", root: root, argument: "absent")
      }
      let marker = url.appendingPathComponent(".fseventsd/no_log")
      #expect(!FileManager.default.fileExists(atPath: marker.path))
    }
  }

  @Test
  internal func entryPoint() throws {
    try withRoot { root, url in
      let path = url.path
      let identifier = try Markers.volumeID(root)
      let arguments = ["Markers", "metadata", path, identifier.uuidString, ""]
      #expect(throws: Markers.Failure.self) {
        try Markers.run(arguments, verify: Markers.validateMount)
      }
      #expect(throws: Markers.Failure.self) {
        try Markers.run(arguments + ["extra"], verify: Markers.validateMount)
      }
      #expect(throws: Markers.Failure.self) {
        try Markers.validateMount(root, path: path, expected: UUID())
      }
      let marker = url.appendingPathComponent(".metadata_never_index")
      #expect(!FileManager.default.fileExists(atPath: marker.path))
      let success = try Markers.run(arguments) { descriptor, actual, expected in
        let observed = try Markers.volumeID(descriptor)
        #expect(observed == identifier)
        #expect(expected == identifier)
        #expect(actual == path)
      }
      #expect(success)
    }
  }

  @Test
  internal func executableRejectsInvalidArguments() throws {
    let product = Bundle(for: Locator.self).bundleURL.deletingLastPathComponent()
    let process = Process()
    process.executableURL = product.appendingPathComponent("Markers")
    process.arguments = ["inspect", "invalid"]
    process.standardError = FileHandle.nullDevice
    try process.run()
    process.waitUntilExit()
    #expect(process.terminationStatus == EX_DATAERR)
  }
}
