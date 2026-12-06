import ArgumentParser
import Foundation
import TCCAuditCore

/// `tcctool remove` — select and remove one row in a System Settings privacy pane.
internal struct RemoveCommand: ParsableCommand {
  /// CLI argument wrapper around `TCCPane` avoiding retroactive conformances.
  internal struct PaneArgument: ExpressibleByArgument {
    internal let pane: TCCPane

    internal init?(argument: String) {
      guard let decoded = TCCPane(rawValue: argument) else {
        return nil
      }
      pane = decoded
    }
  }

  /// Subcommand metadata.
  internal static let configuration = CommandConfiguration(
    commandName: "remove",
    abstract: "Select and remove one uniquely named row from a System Settings privacy pane.",
  )

  /// Privacy pane suffix (`Privacy_AllFiles`, `Privacy_Accessibility`, etc.).
  @Argument(
    help: ArgumentHelp(
      "macOS privacy pane: Privacy_AllFiles, Privacy_Accessibility, "
        + "Privacy_ScreenCapture, Privacy_ListenEvent, Privacy_PostEvent, Privacy_DeveloperTool."
    )
  )
  internal var paneArgument: PaneArgument

  /// Exact display name of the row to select or remove.
  @Argument(help: "Exact display name of the row.")
  internal var name: String

  /// Select and verify the row without pressing Remove.
  @Flag(
    name: [.customShort("n"), .long],
    help: "Select the row and verify without pressing Remove.",
  )
  internal var dryRun = false

  /// Opens the target pane, attaches via AX, and selects or removes `name`.
  ///
  /// - Throws: `ExitCode.failure` if System Settings is unreachable or removal does not complete.
  internal mutating func run() throws {
    let pane = paneArgument.pane
    guard SystemSettingsProcess.ensureRunning(pane: pane) else {
      CLIOutput.writeError("System Settings did not start.")
      throw ExitCode.failure
    }
    guard let process = SystemSettingsProcess.attach() else {
      CLIOutput.writeError("System Settings is not addressable via AX.")
      throw ExitCode.failure
    }

    let outcome = TCCRemover.removeAndVerify(
      process: process,
      pane: pane,
      name: name,
      dryRun: dryRun,
    )
    try reportOutcome(outcome, pane: pane, name: name)
  }

  private func reportOutcome(_ outcome: TCCRemovalOutcome, pane: TCCPane, name: String) throws {
    switch outcome {
    case .selection:
      CLIOutput.writeLine(
        "Selected '\(name)' - verified selection in the \(pane.label) pane; no removal performed."
      )

    case .removed:
      CLIOutput.writeLine("Removed '\(name)' - verified gone from the pane.")

    case .stillPresent:
      CLIOutput.writeError("'\(name)' is still listed - the prompt was likely cancelled.")
      throw ExitCode.failure

    case .unverified(_, _, let observed, let pressed):
      let shown = observed.isEmpty ? "<untitled>" : observed
      let detail =
        pressed
        ? "Remove was pressed; no removal is confirmed."
        : "Remove was not pressed; selection was not revalidated."
      CLIOutput.writeError(
        "Removal unverified for '\(name)': expected the \(pane.label) pane (\(pane.rawValue)), "
          + "but System Settings shows '\(shown)'. \(detail)"
      )
      throw ExitCode.failure

    case .wrongPane(_, let observed):
      let shown = observed.isEmpty ? "<untitled>" : observed
      CLIOutput.writeError(
        "Wrong pane: asked for the \(pane.label) pane (\(pane.rawValue)), "
          + "but System Settings shows '\(shown)' - nothing was selected or removed."
      )
      throw ExitCode.failure

    case .notFound:
      CLIOutput.writeError("No row named '\(name)' in the \(pane.rawValue) pane.")
      throw ExitCode.failure

    case .refused(_, _, let occurrences):
      CLIOutput.writeError(
        "Refused: \(occurrences) rows named '\(name)' - cannot tell dead from live."
      )
      throw ExitCode.failure

    case .selectFailed:
      CLIOutput.writeError("The row could not be selected via AX.")
      throw ExitCode.failure

    case .removeButtonMissing:
      CLIOutput.writeError("No Remove button existed after selecting '\(name)'.")
      throw ExitCode.failure

    case .pressFailed, .pressed:
      CLIOutput.writeError("Removal did not complete.")
      throw ExitCode.failure
    }
  }
}
