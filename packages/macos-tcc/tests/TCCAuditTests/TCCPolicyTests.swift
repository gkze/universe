import Foundation
import TCCAuditCore
import Testing

/// Unit tests for `TCCPolicy` validation failures and `LaunchServices` error
/// paths.
internal struct TCCPolicyTests {
  private static func makeTempDirectory() throws -> URL {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("macos-tcc-policy-tests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
  }

  private static func assertInvalidPolicyJSON(
    in directory: URL,
    filename: String,
    contents: String,
  ) throws {
    let url = directory.appendingPathComponent(filename)
    try Data(contents.utf8).write(to: url)
    #expect {
      _ = try TCCPolicy.load(from: url, allowMissing: false)
    } throws: { error in
      guard case TCCPolicyError.invalidJSON(let path, _) = error else {
        return false
      }
      return path == url.path
    }
  }

  @Test("TCCPolicy rejects missing explicit file, invalid JSON, unknown keys, and empty strings")
  internal func policyValidationFailures() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let missingURL = tempDir.appendingPathComponent("absent.json")
    #expect {
      _ = try TCCPolicy.load(from: missingURL, allowMissing: false)
    } throws: { error in
      guard case TCCPolicyError.unreadable(let path, _) = error else {
        return false
      }
      return path == missingURL.path
    }

    try Self.assertInvalidPolicyJSON(in: tempDir, filename: "bad.json", contents: "{not json")
    try Self.assertInvalidPolicyJSON(
      in: tempDir,
      filename: "unknown-key.json",
      contents: #"{"keepPrefixes": ["com.example."], "unexpected": true}"#,
    )
    try Self.assertInvalidPolicyJSON(
      in: tempDir,
      filename: "empty-prefix.json",
      contents: #"{"keepPrefixes": [""]}"#,
    )
  }

  @Test("LaunchServices reports launchFailed, nonZeroExit, and emptyDump errors")
  internal func launchServicesErrorPaths() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let missingBinary = tempDir.appendingPathComponent("no-such-lsregister").path
    #expect {
      _ = try LaunchServices.registeredBundleIDs(executablePath: missingBinary)
    } throws: { error in
      guard case LaunchServicesError.launchFailed(let path, _) = error else {
        return false
      }
      return path == missingBinary
    }

    #expect {
      _ = try LaunchServices.registeredBundleIDs(executablePath: "/usr/bin/false")
    } throws: { error in
      guard case LaunchServicesError.nonZeroExit(let status, _) = error else {
        return false
      }
      return status != 0
    }

    #expect(throws: LaunchServicesError.emptyDump) {
      _ = try LaunchServices.registeredBundleIDs(executablePath: "/usr/bin/true")
    }
  }

  @Test("LaunchServices decodes dumps containing non-UTF-8 bytes")
  internal func launchServicesDecodesNonUTF8Dump() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let fixtureURL = tempDir.appendingPathComponent("dump.bin")
    var dumpData = Data("path: /Applications/Caf".utf8)
    dumpData.append(0xE9)
    dumpData.append(Data(".app\nidentifier: com.example.ValidApp (0x1)\n".utf8))
    try dumpData.write(to: fixtureURL)

    let scriptURL = tempDir.appendingPathComponent("fake-lsregister")
    let script = "#!/bin/sh\nexec /bin/cat \"\(fixtureURL.path)\"\n"
    try Data(script.utf8).write(to: scriptURL)
    try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

    let identifiers = try LaunchServices.registeredBundleIDs(executablePath: scriptURL.path)
    #expect(identifiers == ["com.example.ValidApp"])
  }
}
