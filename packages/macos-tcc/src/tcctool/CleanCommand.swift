import ArgumentParser
import Foundation
import TCCAuditCore

/// `tcctool clean` — select and remove every actionable dead-path TCC row.
internal struct CleanCommand: ParsableCommand {
  internal struct CleanResultRow: Codable, Equatable {
    internal let pane: String
    internal let name: String
    internal let outcome: String
    internal let handled: Bool
  }

  internal struct CleanPayload: Codable, Equatable {
    internal let results: [CleanResultRow]
    internal let failed: Int
    internal let skipped: Int
  }

  private enum ProcessResolution {
    case attached(SystemSettingsProcess)
    case failed(String)
  }

  /// Subcommand metadata.
  internal static let configuration = CommandConfiguration(
    commandName: "clean",
    abstract: "Select and remove every actionable dead-path row via System Settings.",
  )

  private static let paneColumnWidth = 22
  private static let nameColumnWidth = 30

  /// Verify pane and unique selection for every actionable row without pressing Remove.
  @Flag(
    name: [.customShort("n"), .long],
    help: "Select and verify every actionable row without pressing Remove.",
  )
  internal var dryRun = false

  /// Emit machine-readable JSON instead of plain lines.
  @Flag(
    name: [.short, .long],
    help: "Emit machine-readable JSON output.",
  )
  internal var json = false

  /// Optional policy configuration file overriding `$XDG_CONFIG_HOME/tcctool/config.json`.
  @Option(
    name: .long,
    help: "Path to a tcctool JSON policy config file.",
  )
  internal var config: String?

  /// Runs pane-driven cleanup across all actionable dead-path rows.
  ///
  /// - Throws: `ExitCode.failure` if any actionable row was not handled, or
  ///   `CLIOutput.operationalFailureExitCode` if database or LaunchServices reads fail.
  internal mutating func run() throws {
    let policy = try CLIOutput.loadPolicy(explicitPath: config)
    let index = BundleIndex.scan(extraGlobs: policy.extraAppGlobs)
    let registered = try CLIOutput.loadRegisteredBundleIDs()
    let snapshot = try CLIOutput.loadSnapshot(explicitPath: nil)

    let auditor = TCCAuditor(
      index: index,
      isRegistered: { registered.contains($0) },
      policy: policy,
    )
    let verdicts = auditor.classify(snapshot: snapshot)
    let actionable = auditor.actionable(from: verdicts)
    let skippedCount = verdicts.count { verdict in
      switch verdict {
      case .hiddenOrphan, .nameAmbiguous:
        true

      default:
        false
      }
    }

    let results = processActionableRows(actionable)
    let failedCount = results.count { !$0.handled }

    if json {
      try CLIOutput.writeJSON(
        CleanPayload(results: results, failed: failedCount, skipped: skippedCount)
      )
    } else {
      for result in results {
        let paneColumn = CLIOutput.padRight(result.pane, to: Self.paneColumnWidth)
        let nameColumn = CLIOutput.padRight(result.name, to: Self.nameColumnWidth)
        CLIOutput.writeLine("\(paneColumn) \(nameColumn) \(result.outcome)")
      }
      if skippedCount > 0 {
        CLIOutput.writeLine(
          "\(skippedCount) inert or ambiguous row(s) skipped - see 'tcctool audit'."
        )
      }
      if results.isEmpty {
        CLIOutput.writeLine("No actionable dead-path rows to clean.")
      }
    }

    if failedCount > 0 {
      CLIOutput.writeError(
        "\(failedCount) of \(results.count) row(s) did not complete - "
          + "resolve the reported outcomes and rerun 'tcctool clean'."
      )
      throw ExitCode.failure
    }
  }

  private func processActionableRows(_ actionable: [ActionableDeadPath]) -> [CleanResultRow] {
    var activeProcess: SystemSettingsProcess?
    var activePane: TCCPane?
    var results: [CleanResultRow] = []

    for deadPath in actionable {
      let pane = deadPath.entry.service.pane
      let process: SystemSettingsProcess
      switch resolveProcess(for: pane, activeProcess: &activeProcess, activePane: &activePane) {
      case .attached(let resolved):
        process = resolved

      case .failed(let reason):
        results.append(
          CleanResultRow(pane: pane.rawValue, name: deadPath.name, outcome: reason, handled: false)
        )
        continue
      }

      let outcome = TCCRemover.removeAndVerify(
        process: process,
        pane: pane,
        name: deadPath.name,
        dryRun: dryRun,
      )
      switch outcome {
      case .unverified, .wrongPane:
        activeProcess = nil
        activePane = nil

      default:
        break
      }
      reportFailureDetail(outcome: outcome, pane: pane, name: deadPath.name)
      results.append(
        CleanResultRow(
          pane: pane.rawValue,
          name: deadPath.name,
          outcome: outcome.outcomeName,
          handled: outcome.isHandled,
        )
      )
    }

    return results
  }

  private func resolveProcess(
    for pane: TCCPane,
    activeProcess: inout SystemSettingsProcess?,
    activePane: inout TCCPane?,
  ) -> ProcessResolution {
    if let existing = activeProcess, activePane == pane {
      if SystemSettingsProcess.runningPID() == existing.pid {
        return .attached(existing)
      }
    }

    activeProcess = nil
    activePane = nil
    guard SystemSettingsProcess.ensureRunning(pane: pane) else {
      return .failed("failed (System Settings did not start)")
    }
    guard let attached = SystemSettingsProcess.attach() else {
      return .failed("failed (System Settings not addressable via AX)")
    }
    activeProcess = attached
    activePane = pane
    return .attached(attached)
  }

  private func reportFailureDetail(outcome: TCCRemovalOutcome, pane: TCCPane, name: String) {
    switch outcome {
    case .wrongPane(_, let observed):
      let shown = observed.isEmpty ? "<untitled>" : observed
      CLIOutput.writeError(
        "'\(name)' was left alone: asked for the \(pane.label) pane (\(pane.rawValue)), "
          + "but System Settings shows '\(shown)'."
      )

    case .unverified(_, _, let observed, let pressed):
      let shown = observed.isEmpty ? "<untitled>" : observed
      let timing = pressed ? "after Remove was pressed." : "before Remove was pressed."
      CLIOutput.writeError(
        "'\(name)' removal is unverified: System Settings stopped showing \(pane.label) "
          + "(\(pane.rawValue)) and now shows '\(shown)' \(timing)"
      )

    case .stillPresent:
      CLIOutput.writeError("'\(name)' is still listed - the prompt was likely cancelled.")

    default:
      break
    }
  }
}
