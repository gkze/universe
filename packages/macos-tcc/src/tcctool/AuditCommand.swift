import ArgumentParser
import Foundation
import TCCAuditCore

/// `tcctool audit` — classify every macOS TCC privacy-list entry.
internal struct AuditCommand: ParsableCommand {
  internal struct AuditRow: Codable, Equatable {
    internal let section: String
    internal let auth: String
    internal let status: String
    internal let client: String
    internal let reason: String
  }

  internal struct AuditPayload: Codable, Equatable {
    internal let rows: [AuditRow]
    internal let actionable: Int
  }

  /// Subcommand metadata.
  internal static let configuration = CommandConfiguration(
    commandName: "audit",
    abstract: "Classify every macOS TCC privacy-list entry.",
  )

  /// Include valid (`live`) and Apple-owned (`system`) rows in addition to stale entries.
  @Flag(
    name: [.short, .long],
    help: "Include valid (live) and Apple-owned (system) rows.",
  )
  internal var all = false

  /// Emit machine-readable JSON instead of an aligned text table.
  @Flag(
    name: [.short, .long],
    help: "Emit machine-readable JSON instead of a table.",
  )
  internal var json = false

  /// Override path to `TCC.db` (defaults to `/Library/Application Support/com.apple.TCC/TCC.db`).
  @Option(
    name: .customLong("db"),
    help: "Path to a TCC SQLite database (defaults to the system TCC.db).",
  )
  internal var databasePath: String?

  /// Optional policy configuration file overriding `$XDG_CONFIG_HOME/tcctool/config.json`.
  @Option(
    name: .long,
    help: "Path to a tcctool JSON policy config file.",
  )
  internal var config: String?

  private static func renderRow(for verdict: TCCVerdict, showAll: Bool) -> AuditRow? {
    switch verdict {
    case .system(let entry):
      showAll
        ? AuditRow(
          section: entry.service.pageLabel,
          auth: "n/a",
          status: "system",
          client: entry.client,
          reason: "",
        )
        : nil

    case .live(let entry, let name):
      showAll
        ? AuditRow(
          section: entry.service.pageLabel,
          auth: entry.auth.displayLabel,
          status: "live",
          client: entry.client,
          reason: name == entry.client ? "" : name,
        )
        : nil

    case .deadPath(let entry, let name):
      makeRow(entry: entry, status: "dead-path", reason: "binary missing (pane row: \(name))")

    case .hiddenOrphan(let entry):
      makeRow(
        entry: entry,
        status: "hidden-orphan",
        reason: "unregistered bundle id (hidden in pane, inert)",
      )

    case .nameAmbiguous(let entry, let name, let occurrences):
      makeRow(
        entry: entry,
        status: "name-ambiguous",
        reason: "\(occurrences) rows named '\(name)' in pane",
      )

    case .policyKept(let entry, let reason):
      makeRow(entry: entry, status: "policy-kept", reason: reason)

    case .unrecognized(let entry):
      AuditRow(
        section: entry.serviceKey,
        auth: entry.authValue,
        status: "unrecognized",
        client: entry.client,
        reason: "\(entry.reason) (client_type=\(entry.clientType))",
      )
    }
  }

  private static func makeRow(entry: TCCEntry, status: String, reason: String) -> AuditRow {
    AuditRow(
      section: entry.service.pageLabel,
      auth: entry.auth.displayLabel,
      status: status,
      client: entry.client,
      reason: reason,
    )
  }

  /// Runs the read-only TCC audit.
  ///
  /// - Throws: `ExitCode` on database, LaunchServices, or config errors.
  internal mutating func run() throws {
    let policy = try CLIOutput.loadPolicy(explicitPath: config)
    let index = BundleIndex.scan(extraGlobs: policy.extraAppGlobs)
    let registered = try CLIOutput.loadRegisteredBundleIDs()
    let snapshot = try CLIOutput.loadSnapshot(explicitPath: databasePath)

    let auditor = TCCAuditor(
      index: index,
      isRegistered: { registered.contains($0) },
      policy: policy,
    )
    let verdicts = auditor.classify(snapshot: snapshot)
    let actionableCount = auditor.actionable(from: verdicts).count
    let rows = verdicts.compactMap { Self.renderRow(for: $0, showAll: all) }

    if json {
      try CLIOutput.writeJSON(AuditPayload(rows: rows, actionable: actionableCount))
      return
    }

    if rows.isEmpty {
      CLIOutput.writeLine("No stale TCC entries found.")
      return
    }

    let tableRows = rows.map { row in
      [row.section, row.auth, row.status, row.client, row.reason.isEmpty ? "-" : row.reason]
    }
    CLIOutput.writeTable(
      headers: ["SECTION", "AUTH", "STATUS", "CLIENT", "REASON"],
      rows: tableRows,
    )
  }
}
