import Foundation

/// Installed application bundle identities keyed by `CFBundleIdentifier`.
///
/// Matching TCC entries by bundle identifier instead of display name keeps
/// rebranded apps accurately linked to their installed carriers.
public struct BundleIndex: Equatable, Sendable {
  /// Standard macOS application roots scanned by default.
  public static let defaultAppRoots: [URL] = [
    URL(fileURLWithPath: "/Applications", isDirectory: true),
    FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(
      "Applications",
      isDirectory: true,
    ),
    URL(fileURLWithPath: "/System/Applications", isDirectory: true),
  ]

  /// Extra application bundle globs outside standard roots scanned by default.
  ///
  /// Claude Code's embedded CLI carries `com.anthropic.claude-code` inside
  /// Claude's Application Support directory.
  public static let defaultExtraGlobs: [String] = [
    "~/Library/Application Support/Claude/claude-code/*/claude.app"
  ]

  private static let tildePrefixLength = 2

  /// Installed bundles keyed by `CFBundleIdentifier`.
  public let byID: [String: AppBundle]

  /// Creates an index from an explicit bundle map.
  ///
  /// - Parameter byID: Installed bundles keyed by `CFBundleIdentifier`.
  public init(byID: [String: AppBundle]) {
    self.byID = byID
  }

  /// Scans application roots and extra glob patterns for `Info.plist` files.
  ///
  /// - Parameters:
  ///   - roots: Application directories containing `*.app` bundles.
  ///   - extraGlobs: Extra bundle paths or single-segment `*` globs.
  ///   - homeDirectory: Home directory used to expand leading `~` in globs.
  /// - Returns: A populated `BundleIndex`. The earliest discovered bundle wins
  ///   per ID.
  public static func scan(
    roots: [URL] = defaultAppRoots,
    extraGlobs: [String] = defaultExtraGlobs,
    homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser,
  ) -> Self {
    var collected: [String: AppBundle] = [:]
    let plistURLs =
      plistURLsUnderRoots(roots)
      + extraGlobs.flatMap { expandExtraGlob($0, homeDirectory: homeDirectory) }

    for plistURL in plistURLs {
      guard let bundle = parseBundle(fromPlistAt: plistURL) else {
        continue
      }
      if collected[bundle.bundleID] == nil {
        collected[bundle.bundleID] = bundle
      }
    }
    return Self(byID: collected)
  }

  private static func plistURLsUnderRoots(_ roots: [URL]) -> [URL] {
    let fileManager = FileManager.default
    var results: [URL] = []

    for root in roots {
      guard
        let children = try? fileManager.contentsOfDirectory(
          at: root,
          includingPropertiesForKeys: nil,
          options: [.skipsHiddenFiles],
        )
      else {
        continue
      }
      let apps =
        children
        .filter { $0.pathExtension == "app" }
        .sorted { $0.path < $1.path }
      for appURL in apps {
        let plistURL = appURL.appendingPathComponent("Contents/Info.plist")
        if fileManager.fileExists(atPath: plistURL.path) {
          results.append(plistURL)
        }
      }
    }
    return results
  }

  private static func expandExtraGlob(_ pattern: String, homeDirectory: URL) -> [URL] {
    let expandedPath = expandTilde(in: pattern, homeDirectory: homeDirectory)
    let components = URL(fileURLWithPath: expandedPath).pathComponents
    let fileManager = FileManager.default

    var frontier: [URL] = [URL(fileURLWithPath: "/")]
    for component in components where component != "/" {
      if component.contains("*") {
        var nextFrontier: [URL] = []
        for parent in frontier {
          guard
            let entries = try? fileManager.contentsOfDirectory(
              at: parent,
              includingPropertiesForKeys: nil,
              options: [.skipsHiddenFiles],
            )
          else {
            continue
          }
          let matches =
            entries
            .filter { matchesWildcard(name: $0.lastPathComponent, pattern: component) }
            .sorted { $0.path < $1.path }
          nextFrontier.append(contentsOf: matches)
        }
        frontier = nextFrontier
      } else {
        frontier =
          frontier
          .map { $0.appendingPathComponent(component) }
          .filter { fileManager.fileExists(atPath: $0.path) }
      }
      if frontier.isEmpty {
        return []
      }
    }

    return
      frontier
      .map { $0.appendingPathComponent("Contents/Info.plist") }
      .filter { fileManager.fileExists(atPath: $0.path) }
      .sorted { $0.path < $1.path }
  }

  private static func expandTilde(in path: String, homeDirectory: URL) -> String {
    if path == "~" {
      return homeDirectory.path
    }
    if path.hasPrefix("~/") {
      return
        homeDirectory
        .appendingPathComponent(String(path.dropFirst(tildePrefixLength)))
        .path
    }
    return path
  }

  private static func matchesWildcard(name: String, pattern: String) -> Bool {
    let escaped = NSRegularExpression.escapedPattern(for: pattern)
    let regexPattern = "^" + escaped.replacingOccurrences(of: "\\*", with: ".*") + "$"
    return name.range(of: regexPattern, options: .regularExpression) != nil
  }

  private static func parseBundle(fromPlistAt plistURL: URL) -> AppBundle? {
    guard
      let data = try? Data(contentsOf: plistURL),
      let rawObject = try? PropertyListSerialization.propertyList(from: data, format: nil),
      let dictionary = rawObject as? [String: Any],
      let bundleID = dictionary["CFBundleIdentifier"] as? String,
      !bundleID.isEmpty
    else {
      return nil
    }
    let name =
      (dictionary["CFBundleName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      ?? (dictionary["CFBundleDisplayName"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      ?? bundleID
    let appURL = plistURL.deletingLastPathComponent().deletingLastPathComponent()
    return AppBundle(bundleID: bundleID, name: name, path: appURL)
  }

  /// Returns the installed bundle carrying `bundleID`, if present.
  ///
  /// - Parameter bundleID: Exact `CFBundleIdentifier` to look up.
  /// - Returns: The matching installed bundle, or `nil`.
  public func carrier(for bundleID: String) -> AppBundle? {
    byID[bundleID]
  }

  /// Returns whether `bundleID` is present in this index.
  ///
  /// - Parameter bundleID: Exact `CFBundleIdentifier` to check.
  /// - Returns: `true` if an installed bundle carries `bundleID`.
  public func contains(_ bundleID: String) -> Bool {
    byID[bundleID] != nil
  }
}
