import AppKit
import ArgumentParser
import DisplayNotifyCore
import Foundation

/// Entrypoint for the `display-notify` executable.
@main
internal struct DisplayNotifyMain: ParsableCommand {
  /// CLI metadata for `swift-argument-parser`.
  internal static let configuration = CommandConfiguration(
    commandName: "display-notify",
    abstract: "Watch macOS display topology changes and report external or builtin state.",
  )

  /// Shell command to execute on each transition with the state appended as `$1`.
  @Option(
    name: [.short, .long],
    help: "Run <command> with the state appended on startup and change.",
  )
  internal var command: String?

  /// Whether to report the initial state once and exit instead of watching.
  @Flag(
    name: [.customShort("e"), .long],
    help: "Report the current state once and exit immediately.",
  )
  internal var once = false

  /// Rejects empty or whitespace-only `-c` / `--command` values.
  ///
  /// - Throws: `ValidationError` when `command` is blank.
  internal mutating func validate() throws {
    if let command, command.allSatisfy(\.isWhitespace) {
      throw ValidationError("Command after -c/--command must not be empty.")
    }
  }

  /// Reports the initial display state and runs a headless `NSApplication` loop
  /// to receive WindowServer screen-parameter notifications (plain
  /// `CFRunLoopRun()` without an AppKit connection never receives display
  /// reconfiguration events).
  ///
  /// - Throws: `ExitCode.failure` in `--once` mode when CoreGraphics fails to
  ///   report the online display list.
  internal mutating func run() throws {
    let commandToRun = command
    let runOnce = once
    try MainActor.assumeIsolated {
      let observer = DisplayObserver(command: commandToRun)
      let initial = observer.checkAndEmit()
      if runOnce {
        if initial == .queryFailed {
          throw ExitCode.failure
        }
        return
      }
      if initial == .stdoutClosed {
        return
      }

      let app = NSApplication.shared
      app.setActivationPolicy(.prohibited)

      let token = NotificationCenter.default.addObserver(
        forName: NSApplication.didChangeScreenParametersNotification,
        object: nil,
        queue: .main,
      ) { _ in
        MainActor.assumeIsolated {
          if observer.checkAndEmit() == .stdoutClosed {
            app.terminate(nil)
          }
        }
      }

      withExtendedLifetime(token) {
        app.run()
      }
    }
  }
}
