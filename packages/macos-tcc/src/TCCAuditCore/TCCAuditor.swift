import Foundation

/// Deterministic classifier that turns TCC snapshots into typed verdicts.
///
/// All external checks (bundle index, LaunchServices registration, path
/// existence) are injected so classification is pure and reproducible in tests.
public struct TCCAuditor: Sendable {
  /// Executable path prefixes owned by macOS itself.
  public static let systemClientPrefixes: [String] = [
    "/System/",
    "/usr/libexec/",
    "/Library/Apple/",
  ]

  /// Bundle identifier prefixes owned by Apple.
  public static let systemBundlePrefixes: [String] = ["com.apple."]

  private let index: BundleIndex
  private let isRegistered: @Sendable (String) -> Bool
  private let pathExists: @Sendable (String) -> Bool
  private let policy: TCCPolicy

  /// Creates a TCC auditor with injected identity and existence providers.
  ///
  /// - Parameters:
  ///   - index: Installed application bundle index.
  ///   - isRegistered: Exact LaunchServices registration predicate.
  ///   - pathExists: Filesystem existence predicate (defaults to
  ///     `FileManager.default.fileExists`).
  ///   - policy: Device/user keep-list policy (defaults to `.neutral`).
  @preconcurrency
  public init(
    index: BundleIndex,
    isRegistered: @escaping @Sendable (String) -> Bool,
    pathExists: @escaping @Sendable (String) -> Bool = { path in
      FileManager.default.fileExists(atPath: path)
    },
    policy: TCCPolicy = .neutral,
  ) {
    self.index = index
    self.isRegistered = isRegistered
    self.pathExists = pathExists
    self.policy = policy
  }

  private static func isSystem(_ entry: TCCEntry) -> Bool {
    switch entry.kind {
    case .path:
      systemClientPrefixes.contains { entry.client.hasPrefix($0) }

    case .bundleID:
      systemBundlePrefixes.contains { entry.client.hasPrefix($0) }
    }
  }

  /// Classifies every row in a `TCCSnapshot` into typed verdicts.
  ///
  /// - Parameter snapshot: Decoded and unrecognized rows from `TCCDatabase`.
  /// - Returns: Verdicts for unrecognized rows followed by decoded entries.
  public func classify(snapshot: TCCSnapshot) -> [TCCVerdict] {
    classify(entries: snapshot.entries, unrecognized: snapshot.unrecognized)
  }

  /// Classifies decoded entries and unrecognized rows into typed verdicts.
  ///
  /// - Parameters:
  ///   - entries: Decoded TCC entries.
  ///   - unrecognized: Unrecognized database rows to preserve in output.
  /// - Returns: Verdicts for all rows.
  public func classify(
    entries: [TCCEntry],
    unrecognized: [TCCUnrecognizedEntry] = [],
  ) -> [TCCVerdict] {
    let counts = countVisibleNames(entries: entries)
    var verdicts: [TCCVerdict] = unrecognized.map { .unrecognized($0) }
    verdicts.reserveCapacity(unrecognized.count + entries.count)
    for entry in entries {
      verdicts.append(classifyOne(entry: entry, counts: counts))
    }
    return verdicts
  }

  /// Filters verdicts down to actionable dead-path targets.
  ///
  /// - Parameter verdicts: Verdicts returned by `classify`.
  /// - Returns: Every unambiguous dead-path row eligible for pane removal.
  public func actionable(from verdicts: [TCCVerdict]) -> [ActionableDeadPath] {
    verdicts.compactMap { verdict in
      guard case .deadPath(let entry, let name) = verdict else {
        return nil
      }
      return ActionableDeadPath(entry: entry, name: name)
    }
  }

  private func displayName(for entry: TCCEntry) -> String? {
    switch entry.kind {
    case .path:
      let trimmed =
        entry.client.hasSuffix("/")
        ? String(entry.client.dropLast())
        : entry.client
      if let last = trimmed.split(separator: "/").last, !last.isEmpty {
        return String(last)
      }
      return entry.client

    case .bundleID:
      if let carrier = index.carrier(for: entry.client) {
        return carrier.name
      }
      if isRegistered(entry.client) {
        return entry.client
      }
      return nil
    }
  }

  private func isStale(_ entry: TCCEntry) -> Bool {
    switch entry.kind {
    case .path:
      !pathExists(entry.client)

    case .bundleID:
      index.carrier(for: entry.client) == nil && !isRegistered(entry.client)
    }
  }

  private func keptReason(for entry: TCCEntry) -> String? {
    if policy.keepPrefixes.contains(where: { entry.client.hasPrefix($0) }) {
      return "company-managed identity"
    }
    if policy.keepBundleIDs.contains(entry.client) {
      return "known-keep identity"
    }
    return nil
  }

  private func countVisibleNames(entries: [TCCEntry]) -> [VisibleNameKey: Int] {
    var counts: [VisibleNameKey: Int] = [:]
    for entry in entries where !Self.isSystem(entry) {
      if let name = displayName(for: entry) {
        let key = VisibleNameKey(service: entry.service, name: name)
        counts[key, default: 0] += 1
      }
    }
    return counts
  }

  private func classifyOne(
    entry: TCCEntry,
    counts: [VisibleNameKey: Int],
  ) -> TCCVerdict {
    if Self.isSystem(entry) {
      return .system(entry)
    }

    let stale = isStale(entry)
    if stale, let reason = keptReason(for: entry) {
      return .policyKept(entry, reason: reason)
    }

    let name = displayName(for: entry)
    switch entry.kind {
    case .path:
      let resolvedName = name ?? ""
      guard stale else {
        return .live(entry, name: resolvedName)
      }
      let key = VisibleNameKey(service: entry.service, name: resolvedName)
      let occurrences = counts[key, default: 0]
      if occurrences > 1 {
        return .nameAmbiguous(entry, name: resolvedName, occurrences: occurrences)
      }
      return .deadPath(entry, name: resolvedName)

    case .bundleID:
      if stale {
        return .hiddenOrphan(entry)
      }
      return .live(entry, name: name ?? entry.client)
    }
  }
}
