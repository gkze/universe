import DisplayNotifyCore
import Foundation
import Testing

@testable import display_notify

/// Unit and CLI integration tests for `display-notify`.
internal struct DisplayNotifyTests {
  /// Captured output from a `display-notify` subprocess invocation.
  internal struct RunResult {
    internal let exitCode: Int32
    internal let stdout: String
    internal let stderr: String
  }

  private static let usageExitCode: Int32 = EX_USAGE

  private static func executableURL() throws -> URL {
    let packageRoot = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let binary = packageRoot.appendingPathComponent(".build/debug/display-notify")
    try #require(
      FileManager.default.isExecutableFile(atPath: binary.path),
      "expected built display-notify binary at \(binary.path)",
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

  @Test("classifies built-in only and empty display lists as builtin")
  internal func classifyBuiltin() {
    #expect(DisplayState.classify(builtinFlags: []) == .builtin)
    #expect(DisplayState.classify(builtinFlags: [true]) == .builtin)
  }

  @Test("classifies any non-built-in display as external")
  internal func classifyExternal() {
    #expect(DisplayState.classify(builtinFlags: [false]) == .external)
    #expect(DisplayState.classify(builtinFlags: [true, false]) == .external)
    #expect(DisplayState.classify(builtinFlags: [false, false]) == .external)
  }

  @Test("tracker emits initial state and deduplicates repeated states")
  internal func trackerDeduplicates() {
    var tracker = DisplayTracker()
    #expect(tracker.update(.builtin) == .builtin)
    #expect(tracker.update(.builtin) == nil)
    #expect(tracker.update(.external) == .external)
    #expect(tracker.update(.external) == nil)
    #expect(tracker.update(.builtin) == .builtin)
  }

  @Test("CLI prints usage on --help and exits EX_USAGE on invalid arguments")
  internal func cliHelpAndErrors() throws {
    let help = try Self.runCLI(["--help"])
    #expect(help.exitCode == 0)
    #expect(help.stdout.contains("USAGE: display-notify"))

    let bad = try Self.runCLI(["--bogus"])
    #expect(bad.exitCode == Self.usageExitCode)
    #expect(bad.stderr.contains("Unknown option '--bogus'"))

    let missing = try Self.runCLI(["-c"])
    #expect(missing.exitCode == Self.usageExitCode)

    let empty = try Self.runCLI(["-c", ""])
    #expect(empty.exitCode == Self.usageExitCode)
    #expect(empty.stderr.contains("must not be empty"))

    let whitespace = try Self.runCLI(["-c", "   "])
    #expect(whitespace.exitCode == Self.usageExitCode)
    #expect(whitespace.stderr.contains("must not be empty"))
  }

  @Test("CLI --once emits valid state and -c passes state as $1")
  internal func cliOnceAndCommand() throws {
    let once = try Self.runCLI(["--once"])
    #expect(once.exitCode == 0)
    let state = once.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
    #expect(state == "builtin" || state == "external")

    let viaCommand = try Self.runCLI(["--once", "-c", "printf 'state:%s'"])
    #expect(viaCommand.exitCode == 0)
    #expect(viaCommand.stdout == "state:\(state)")

    let failingChild = try Self.runCLI(["--once", "-c", "sh -c 'exit 7' --"])
    #expect(failingChild.exitCode == 0)
    #expect(failingChild.stderr.contains("exited with status 7"))
  }

  @Test("observer preserves lastState across queryFailed results")
  @MainActor
  internal func observerPreservesStateOnQueryFailed() {
    let sequence: [DisplayState?] = [.external, nil, .external, .builtin]
    var cursor = 0
    var emitted: [DisplayState] = []

    let observer = DisplayObserver(
      queryState: {
        defer { cursor += 1 }
        return sequence[cursor]
      },
      emit: { state in
        emitted.append(state)
        return .emitted
      },
    )

    #expect(observer.checkAndEmit() == .emitted)
    #expect(observer.checkAndEmit() == .queryFailed)
    #expect(observer.checkAndEmit() == .unchanged)
    #expect(observer.checkAndEmit() == .emitted)
    #expect(emitted == [.external, .builtin])
  }

  @Test("observer propagates stdoutClosed when emit reports closed stream")
  @MainActor
  internal func observerPropagatesStdoutClosed() {
    var emitted: [DisplayState] = []
    let observer = DisplayObserver(
      queryState: { .builtin },
      emit: { state in
        emitted.append(state)
        return .stdoutClosed
      },
    )

    #expect(observer.checkAndEmit() == .stdoutClosed)
    #expect(emitted == [.builtin])
  }

  @Test("observer deduplicates repeated states across multiple transitions")
  @MainActor
  internal func observerDeduplicatesMultiTransitions() {
    let sequence: [DisplayState] = [.builtin, .builtin, .external, .external, .builtin, .external]
    var cursor = 0
    var emitted: [DisplayState] = []

    let observer = DisplayObserver(
      queryState: {
        defer { cursor += 1 }
        return sequence[cursor]
      },
      emit: { state in
        emitted.append(state)
        return .emitted
      },
    )

    let outcomes = sequence.map { _ in observer.checkAndEmit() }
    #expect(outcomes == [.emitted, .unchanged, .emitted, .unchanged, .emitted, .emitted])
    #expect(emitted == [.builtin, .external, .builtin, .external])
  }
}
