import ArgumentParser
import Foundation
import TCCAuditCore

/// Shared CLI output helpers for stdout, stderr, JSON, and aligned text tables.
internal enum CLIOutput {
  private static let operationalFailureCode: Int32 = 2

  /// Operational failure exit code (`2`): unreadable TCC.db, LaunchServices
  /// failure, or bad config.
  internal static let operationalFailureExitCode = ExitCode(operationalFailureCode)

  /// Writes a single line to standard output.
  ///
  /// - Parameter line: Text to write (a trailing newline is appended).
  internal static func writeLine(_ line: String) {
    try? FileHandle.standardOutput.write(contentsOf: Data("\(line)\n".utf8))
  }

  /// Writes a single line to standard error.
  ///
  /// - Parameter line: Diagnostic text to write (a trailing newline is
  ///   appended).
  internal static func writeError(_ line: String) {
    try? FileHandle.standardError.write(contentsOf: Data("\(line)\n".utf8))
  }

  /// Reports an unreadable snapshot or a change of pane.
  internal static func reportUnverified(_ outcome: TCCRemovalOutcome) {
    switch outcome {
    case .rowsUnavailable(let pane, let name, let pressed):
      let detail = pressed ? "Removal cannot be confirmed." : "Remove was not pressed."
      writeError("Unable to read all rows in the \(pane.label) pane for '\(name)'. \(detail)")

    case .unverified(let pane, let name, let observed, let pressed):
      let shown = observed.isEmpty ? "<untitled>" : observed
      let timing = pressed ? "after Remove was pressed." : "before Remove was pressed."
      let reason = "expected \(pane.label), saw '\(shown)' \(timing)"
      writeError("Removal unverified for '\(name)': \(reason)")

    default:
      break
    }
  }

  /// Encodes an `Encodable` payload as pretty-printed sorted JSON to stdout.
  ///
  /// - Parameter value: Payload to encode.
  /// - Throws: `EncodingError` if JSON encoding fails.
  internal static func writeJSON<T: Encodable>(_ value: T) throws {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    let data = try encoder.encode(value)
    let text = String(bytes: data, encoding: .utf8) ?? ""
    writeLine(text)
  }

  /// Renders a plain aligned table to standard output.
  ///
  /// - Parameters:
  ///   - headers: Column header titles.
  ///   - rows: Data rows matching `headers.count`.
  internal static func writeTable(headers: [String], rows: [[String]]) {
    var widths = headers.map(\.count)
    for row in rows {
      for (index, cell) in row.enumerated() where index < widths.count {
        widths[index] = max(widths[index], cell.count)
      }
    }

    let formatRow: ([String]) -> String = { columns in
      columns.enumerated()
        .map { index, cell in
          let width = index < widths.count ? widths[index] : cell.count
          return padRight(cell, to: width)
        }
        .joined(separator: "  ")
    }

    writeLine(formatRow(headers))
    writeLine(widths.map { String(repeating: "-", count: $0) }.joined(separator: "  "))
    for row in rows {
      writeLine(formatRow(row))
    }
  }

  /// Loads `TCCPolicy` from an explicit `--config` path or the default XDG
  /// path.
  ///
  /// - Parameter explicitPath: Optional `--config` path from CLI flags.
  /// - Returns: Loaded policy, or `.neutral` when the default file is absent.
  /// - Throws: `operationalFailureExitCode` after printing a diagnostic.
  internal static func loadPolicy(explicitPath: String?) throws -> TCCPolicy {
    let url: URL
    let allowMissing: Bool
    if let explicitPath {
      url = URL(fileURLWithPath: explicitPath)
      allowMissing = false
    } else {
      url = TCCPolicy.defaultConfigURL()
      allowMissing = true
    }

    do {
      return try TCCPolicy.load(from: url, allowMissing: allowMissing)
    } catch {
      writeError(error.localizedDescription)
      throw operationalFailureExitCode
    }
  }

  /// Reads the TCC database and exits with code 2 plus a Full Disk Access hint
  /// on failure.
  ///
  /// - Parameter explicitPath: Optional `--db` override path.
  /// - Returns: Read-only `TCCSnapshot`.
  /// - Throws: `operationalFailureExitCode` after printing a diagnostic.
  internal static func loadSnapshot(explicitPath: String?) throws -> TCCSnapshot {
    let url = explicitPath.map { URL(fileURLWithPath: $0) } ?? TCCDatabase.defaultURL
    do {
      return try TCCDatabase.readSnapshot(at: url)
    } catch {
      writeError(
        """
        Cannot read \(url.path): \(error.localizedDescription)
        hint: if reading the system TCC.db, grant the invoking terminal Full Disk Access \
        in System Settings > Privacy & Security.
        """
      )
      throw operationalFailureExitCode
    }
  }

  /// Queries LaunchServices exact bundle identifiers and exits with code 2 on
  /// failure.
  ///
  /// - Returns: Set of bundle identifiers registered in LaunchServices.
  /// - Throws: `operationalFailureExitCode` after printing a diagnostic.
  internal static func loadRegisteredBundleIDs() throws -> Set<String> {
    do {
      return try LaunchServices.registeredBundleIDs()
    } catch {
      writeError("Cannot inspect LaunchServices registrations: \(error.localizedDescription)")
      throw operationalFailureExitCode
    }
  }

  /// Right-pads `text` with spaces to `width` characters.
  ///
  /// - Parameters:
  ///   - text: Input string.
  ///   - width: Minimum column width.
  /// - Returns: Padded string.
  internal static func padRight(_ text: String, to width: Int) -> String {
    let padding = max(0, width - text.count)
    return text + String(repeating: " ", count: padding)
  }
}
