import Foundation
import Testing

@testable import bundle

internal struct ArchiveTests {
  private let files = FileManager.default
  private let old = Data("previous".utf8)
  private let new = Data("replacement".utf8)

  private func withDestination(_ test: (URL) throws -> Void) throws {
    let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try files.createDirectory(at: root, withIntermediateDirectories: false)
    defer { try? files.removeItem(at: root) }
    try test(root.appendingPathComponent("app.zip"))
  }

  @Test
  internal func protectsDirectoryAndLinks() throws {
    try withDestination { url in
      try files.createDirectory(at: url, withIntermediateDirectories: false)
      let child = url.appendingPathComponent("keep")
      try old.write(to: child)
      let link = url.appendingPathComponent("link")
      try files.createSymbolicLink(at: link, withDestinationURL: child)
      let dangling = url.appendingPathComponent("dangling")
      let missing = url.appendingPathComponent("missing")
      try files.createSymbolicLink(at: dangling, withDestinationURL: missing)
      for target in [url, link, dangling] {
        #expect(throws: Archive.Failure.unsafeDestination) {
          try Archive(destination: target, overwrite: true).publish { try new.write(to: $0) }
        }
      }
      #expect(try Data(contentsOf: child) == old)
      #expect(try files.destinationOfSymbolicLink(atPath: link.path) == child.path)
      #expect(try files.destinationOfSymbolicLink(atPath: dangling.path).hasSuffix("/missing"))
    }
  }

  @Test
  internal func requiresOverwrite() throws {
    try withDestination { url in
      let archive = Archive(destination: url, overwrite: false)
      try archive.publish { try old.write(to: $0) }
      #expect(throws: Archive.Failure.overwriteRequired) {
        try archive.publish { try new.write(to: $0) }
      }
      #expect(try Data(contentsOf: url) == old)
      try Archive(destination: url, overwrite: true).publish { temporary in
        try new.write(to: temporary)
        #expect(try Data(contentsOf: url) == old)
      }
      #expect(try Data(contentsOf: url) == new)
    }
  }

  @Test
  internal func failedWriterPreservesOriginal() throws {
    struct Interrupted: Error {}
    try withDestination { url in
      try old.write(to: url)
      #expect(throws: Interrupted.self) {
        try Archive(destination: url, overwrite: true).publish { temporary in
          try new.write(to: temporary)
          throw Interrupted()
        }
      }
      #expect(try Data(contentsOf: url) == old)
      #expect(
        try files.contentsOfDirectory(atPath: url.deletingLastPathComponent().path) == ["app.zip"])
    }
  }

  @Test
  internal func preservesFileCreatedDuringWrite() throws {
    try withDestination { url in
      #expect(throws: Archive.Failure.overwriteRequired) {
        try Archive(destination: url, overwrite: false).publish { temporary in
          try new.write(to: temporary)
          try old.write(to: url)
        }
      }
      let contents = try Data(contentsOf: url)
      #expect(contents == old)
    }
  }
}
