import Foundation
import SQLite3
import Testing

/// Subprocess integration tests for the `tcctool` executable.
internal struct TCCCLITests {
  internal struct RunResult {
    internal let exitCode: Int32
    internal let stdout: String
    internal let stderr: String
  }

  private static let usageExitCode: Int32 = EX_USAGE
  private static let operationalFailureCode: Int32 = 2

  private static func executableURL() throws -> URL {
    let packageRoot = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let binary = packageRoot.appendingPathComponent(".build/debug/tcctool")
    try #require(
      FileManager.default.isExecutableFile(atPath: binary.path),
      "expected built tcctool binary at \(binary.path)",
    )
    return binary
  }

  private static func runCLI(_ arguments: [String]) throws -> RunResult {
    let process = Process()
    process.executableURL = try executableURL()
    process.arguments = arguments

    let stdoutPipe = Pipe()
    let stderrPipe = Pipe()
    process.standardOutput = stdoutPipe
    process.standardError = stderrPipe

    try process.run()
    process.waitUntilExit()

    let stdoutData = stdoutPipe.fileHandleForReading.readDataToEndOfFile()
    let stderrData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
    let stdout = try #require(String(bytes: stdoutData, encoding: .utf8))
    let stderr = try #require(String(bytes: stderrData, encoding: .utf8))
    return RunResult(exitCode: process.terminationStatus, stdout: stdout, stderr: stderr)
  }

  private static func createFixtureDatabase(at url: URL, statements: [String]) throws {
    var handle: OpaquePointer?
    try #require(sqlite3_open(url.path, &handle) == SQLITE_OK)
    let database = try #require(handle)
    defer { sqlite3_close(database) }

    for sql in statements {
      try #require(sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK)
    }
  }

  @Test("CLI prints help, audits fixture DB as JSON, and exits 2 on missing DB")
  internal func cliIntegration() throws {
    let help = try Self.runCLI(["--help"])
    #expect(help.exitCode == 0)
    #expect(help.stdout.contains("USAGE: tcctool"))

    let bad = try Self.runCLI(["--bogus"])
    #expect(bad.exitCode == Self.usageExitCode)

    let tempDir = FileManager.default.temporaryDirectory
      .appendingPathComponent("macos-tcc-cli-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let missing = try Self.runCLI(["audit", "--db", tempDir.appendingPathComponent("nope.db").path])
    #expect(missing.exitCode == Self.operationalFailureCode)
    #expect(missing.stderr.contains("Full Disk Access"))

    let dbURL = tempDir.appendingPathComponent("TCC.db")
    try Self.createFixtureDatabase(
      at: dbURL,
      statements: [
        "CREATE TABLE access (service TEXT, client_type INTEGER, auth_value INTEGER, client TEXT);",
        "INSERT INTO access VALUES ('kTCCServiceDeveloperTool', 1, 2, '/nonexistent/cli-helper');",
      ],
    )
    let audit = try Self.runCLI(["audit", "--json", "--db", dbURL.path])
    #expect(audit.exitCode == 0)
    #expect(audit.stdout.contains("\"actionable\" : 1"))
    #expect(audit.stdout.contains("\"status\" : \"dead-path\""))
    #expect(audit.stdout.contains("cli-helper"))
  }
}
