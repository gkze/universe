import CoreGraphics
import DisplayNotifyCore
import Foundation

/// Watches macOS display topology and dispatches state transitions either to
/// stdout or to a user-supplied shell command.
@MainActor
internal final class DisplayObserver {
  /// Outcome of a single display-topology check and dispatch attempt.
  internal enum CheckResult {
    /// A state transition was observed and emitted (or dispatched to `command`).
    case emitted
    /// CoreGraphics failed to report the online display list.
    case queryFailed
    /// Standard output closed in stream mode; watching should stop.
    case stdoutClosed
    /// Display state matched the previously emitted state.
    case unchanged
  }

  private static let initialDisplayCapacity = 32
  private static let maxDisplayQueryAttempts = 4
  private static let capacityGrowthFactor = 2

  private let queryState: @MainActor () -> DisplayState?
  private let emit: @MainActor (DisplayState) -> CheckResult
  private var tracker = DisplayTracker()

  internal convenience init(command: String?) {
    self.init(queryState: Self.currentState) { Self.emit($0, command: command) }
  }

  internal init(
    queryState: @escaping @MainActor () -> DisplayState?,
    emit: @escaping @MainActor (DisplayState) -> CheckResult,
  ) {
    self.queryState = queryState
    self.emit = emit
  }

  /// Queries online displays rather than active displays so mirrored external
  /// monitors still classify as `.external`.
  ///
  /// Uses a single `CGGetOnlineDisplayList` call with a fixed initial capacity
  /// and retries with a doubled buffer only when the buffer fills completely,
  /// avoiding two-call TOCTOU truncation.
  ///
  /// Returns `nil` on CoreGraphics failure so callers preserve the last known
  /// state instead of falsely transitioning to `.builtin`.
  private static func currentState() -> DisplayState? {
    var capacity = initialDisplayCapacity
    for _ in 0..<maxDisplayQueryAttempts {
      var displays = [CGDirectDisplayID](repeating: 0, count: capacity)
      var count: UInt32 = 0
      let status = CGGetOnlineDisplayList(UInt32(capacity), &displays, &count)
      guard status == .success else {
        writeStderr("display-notify: CGGetOnlineDisplayList failed (\(status.rawValue))\n")
        return nil
      }
      if Int(count) < capacity {
        let flags = displays.prefix(Int(count)).map { CGDisplayIsBuiltin($0) != 0 }
        return DisplayState.classify(builtinFlags: flags)
      }
      capacity *= capacityGrowthFactor
    }
    writeStderr("display-notify: CGGetOnlineDisplayList exceeded capacity \(capacity)\n")
    return nil
  }

  private static func writeStderr(_ message: String) {
    try? FileHandle.standardError.write(contentsOf: Data(message.utf8))
  }

  /// Emits `state` to stdout or runs `command` with `state` as `$1`.
  ///
  /// - Parameters:
  ///   - state: The display state to emit.
  ///   - command: Shell command to run, or `nil` for stdout.
  /// - Returns: `.stdoutClosed` only when stdout is closed in stream mode and
  ///   watching should stop; otherwise `.emitted`.
  private static func emit(_ state: DisplayState, command: String?) -> CheckResult {
    guard let command else {
      do {
        try FileHandle.standardOutput.write(contentsOf: Data("\(state)\n".utf8))
        return .emitted
      } catch {
        return .stdoutClosed
      }
    }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/sh")
    process.arguments = ["-c", "\(command) \"$1\"", "_", state.description]
    do {
      try process.run()
    } catch {
      writeStderr("display-notify: failed to launch command: \(error)\n")
      return .emitted
    }
    process.waitUntilExit()
    if process.terminationStatus != 0 {
      writeStderr("display-notify: command exited with status \(process.terminationStatus)\n")
    }
    return .emitted
  }

  /// Evaluates the current online display list and emits if the state changed.
  ///
  /// - Returns: The outcome of querying and dispatching the display state.
  @discardableResult
  internal func checkAndEmit() -> CheckResult {
    guard let state = queryState() else {
      return .queryFailed
    }
    guard let changed = tracker.update(state) else {
      return .unchanged
    }
    return emit(changed)
  }

  deinit {
    // Process exit releases the observer.
  }
}
