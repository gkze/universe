import Foundation

/// Device- or user-level policy controlling kept identities and extra bundle globs.
///
/// The default policy is person- and organization-neutral so `TCCAuditCore`
/// carries no hardcoded employer or MDM names. Devices provide MDM keep-lists
/// through `$XDG_CONFIG_HOME/tcctool/config.json`.
public struct TCCPolicy: Equatable, Sendable {
  /// Neutral default policy with no organization-specific keep entries.
  public static let neutral = Self(
    keepPrefixes: [],
    keepBundleIDs: [],
    extraAppGlobs: BundleIndex.defaultExtraGlobs,
  )

  /// Bundle-id or path prefixes protected as company-managed identities.
  public let keepPrefixes: [String]
  /// Exact bundle identifiers protected as known-keep identities.
  public let keepBundleIDs: Set<String>
  /// Extra application bundle globs to index (defaults to `BundleIndex.defaultExtraGlobs`
  /// when omitted in config; overrides the default list when set).
  public let extraAppGlobs: [String]

  /// Creates a TCC audit policy.
  ///
  /// - Parameters:
  ///   - keepPrefixes: Prefixes protected as company-managed identities.
  ///   - keepBundleIDs: Exact bundle identifiers protected as known-keep identities.
  ///   - extraAppGlobs: Additional application bundle globs to index.
  public init(
    keepPrefixes: [String] = [],
    keepBundleIDs: Set<String> = [],
    extraAppGlobs: [String] = BundleIndex.defaultExtraGlobs,
  ) {
    self.keepPrefixes = keepPrefixes
    self.keepBundleIDs = keepBundleIDs
    self.extraAppGlobs = extraAppGlobs
  }

  /// Resolves the default XDG configuration file URL (`$XDG_CONFIG_HOME/tcctool/config.json`).
  ///
  /// - Parameters:
  ///   - environment: Process environment dictionary.
  ///   - homeDirectory: Home directory fallback when `XDG_CONFIG_HOME` is unset or empty.
  /// - Returns: The default configuration file path.
  public static func defaultConfigURL(
    environment: [String: String] = ProcessInfo.processInfo.environment,
    homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser,
  ) -> URL {
    let configRoot: URL
    if let xdg = environment["XDG_CONFIG_HOME"], !xdg.isEmpty {
      configRoot = URL(fileURLWithPath: xdg, isDirectory: true)
    } else {
      configRoot = homeDirectory.appendingPathComponent(".config", isDirectory: true)
    }
    return
      configRoot
      .appendingPathComponent("tcctool", isDirectory: true)
      .appendingPathComponent("config.json", isDirectory: false)
  }

  /// Loads a policy from `url`, optionally treating a missing file as `.neutral`.
  ///
  /// - Parameters:
  ///   - url: JSON configuration file path.
  ///   - allowMissing: When `true`, returns `.neutral` if the file does not exist.
  /// - Returns: The decoded policy.
  /// - Throws: `TCCPolicyError` if reading or decoding fails.
  public static func load(from url: URL, allowMissing: Bool) throws -> Self {
    let fileManager = FileManager.default
    if allowMissing, !fileManager.fileExists(atPath: url.path) {
      return .neutral
    }

    let data: Data
    do {
      data = try Data(contentsOf: url)
    } catch {
      throw TCCPolicyError.unreadable(path: url.path, message: error.localizedDescription)
    }

    let decoded: RawPolicyConfig
    do {
      decoded = try JSONDecoder().decode(RawPolicyConfig.self, from: data)
    } catch {
      throw TCCPolicyError.invalidJSON(path: url.path, message: error.localizedDescription)
    }

    return Self(
      keepPrefixes: decoded.keepPrefixes,
      keepBundleIDs: Set(decoded.keepBundleIDs),
      extraAppGlobs: decoded.extraAppGlobs,
    )
  }
}
