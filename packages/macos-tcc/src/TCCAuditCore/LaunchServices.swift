import Foundation

/// Exact-match reader for macOS LaunchServices bundle registrations.
///
/// Matches whole `identifier:` records from `lsregister -dump` rather than
/// substrings or Spotlight (`mdfind`), preventing prefix collisions from
/// hiding stale rows.
public enum LaunchServices {
  /// Fixed path to Apple's LaunchServices registration inspection binary.
  public static let lsregisterPath =
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

  /// Queries live LaunchServices registrations via `lsregister -dump`.
  ///
  /// - Parameter executablePath: Override path to `lsregister` (primarily for testing).
  /// - Returns: The exact set of registered bundle identifiers.
  /// - Throws: `LaunchServicesError` if `lsregister` fails or returns no identifiers.
  public static func registeredBundleIDs(
    executablePath: String = lsregisterPath
  ) throws -> Set<String> {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: executablePath)
    process.arguments = ["-dump"]

    let stdoutPipe = Pipe()
    let stderrPipe = Pipe()
    process.standardOutput = stdoutPipe
    process.standardError = stderrPipe

    do {
      try process.run()
    } catch {
      throw LaunchServicesError.launchFailed(
        path: executablePath,
        message: error.localizedDescription,
      )
    }

    // Drain stderr concurrently so large LaunchServices dumps never block pipe buffers.
    let stderrBox = LockedDataBox()
    let stderrGroup = DispatchGroup()
    stderrGroup.enter()
    DispatchQueue.global(qos: .userInitiated).async {
      stderrBox.store(stderrPipe.fileHandleForReading.readDataToEndOfFile())
      stderrGroup.leave()
    }

    let stdoutData = stdoutPipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    stderrGroup.wait()

    // Lossy UTF-8 decoding preserves diagnostics even if legacy bundle metadata has non-UTF-8 bytes.
    // swiftlint:disable:next optional_data_string_conversion
    let stderrText = String(decoding: stderrBox.read(), as: UTF8.self)
      .trimmingCharacters(in: .whitespacesAndNewlines)
    guard process.terminationStatus == 0 else {
      throw LaunchServicesError.nonZeroExit(status: process.terminationStatus, stderr: stderrText)
    }

    // Lossy UTF-8 decoding prevents isolated non-UTF-8 bytes in legacy metadata from collapsing the dump.
    // swiftlint:disable:next optional_data_string_conversion
    let stdoutText = String(decoding: stdoutData, as: UTF8.self)
    let identifiers = parseRegisteredBundleIDs(from: stdoutText)
    guard !identifiers.isEmpty else {
      throw LaunchServicesError.emptyDump
    }
    return identifiers
  }

  /// Parses exact bundle identifiers from `lsregister -dump` text.
  ///
  /// - Parameter dumpOutput: Raw text output of `lsregister -dump`.
  /// - Returns: Every whole identifier listed on an `identifier:` line.
  public static func parseRegisteredBundleIDs(from dumpOutput: String) -> Set<String> {
    var identifiers: Set<String> = []
    dumpOutput.enumerateLines { line, _ in
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      guard trimmed.hasPrefix("identifier:") else {
        return
      }
      let remainder = trimmed.dropFirst("identifier:".count)
        .trimmingCharacters(in: .whitespaces)
      guard !remainder.isEmpty else {
        return
      }
      // `lsregister -dump` sometimes appends a parenthetical code after the identifier;
      // match only the exact identifier token itself.
      if let token = remainder.split(whereSeparator: \.isWhitespace).first, !token.isEmpty {
        identifiers.insert(String(token))
      }
    }
    return identifiers
  }
}
