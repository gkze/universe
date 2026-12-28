import Foundation
import SQLite3
import TCCAuditCore
import Testing

/// Unit tests for `TCCAuditCore` model, SQLite decoding, bundle indexing,
/// policy, and auditing.
internal struct TCCAuditTests {
  private static func makeTempDirectory() throws -> URL {
    let directory = FileManager.default.temporaryDirectory
      .appendingPathComponent("macos-tcc-tests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
  }

  private static func createFixtureDatabase(at url: URL, statements: [String]) throws {
    var handle: OpaquePointer?
    try #require(sqlite3_open(url.path, &handle) == SQLITE_OK)
    let database = try #require(handle)
    defer { sqlite3_close(database) }

    for sql in statements {
      try #require(sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK)
    }
  }

  @Test("service and pane mappings form a bijection with matching labels")
  internal func servicePaneBijection() {
    for service in TCCService.allCases {
      #expect(service.pane.service == service)
      #expect(service.pane.label == service.pageLabel)
      let pane = service.pane
      let direct = pane == .inputMonitoring || pane == .screenRecording
      #expect(pane.deepLinkURL?.query == (direct ? pane.rawValue : "Privacy"))
    }
    for pane in TCCPane.allCases {
      #expect(pane.service.pane == pane)
    }
  }

  @Test("database reader decodes valid rows and preserves unrecognized rows")
  internal func databaseReadSnapshot() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let dbURL = tempDir.appendingPathComponent("TCC.db")
    try Self.createFixtureDatabase(
      at: dbURL,
      statements: [
        "CREATE TABLE access (service TEXT, client_type INTEGER, auth_value INTEGER, client TEXT);",
        """
        INSERT INTO access VALUES
          ('kTCCServiceSystemPolicyAllFiles', 1, 2, '/opt/missing/bin'),
          ('kTCCServiceAccessibility', 0, 0, 'com.example.App'),
          ('kTCCServiceFutureUnknown', 0, 2, 'com.example.Future'),
          ('kTCCServiceAccessibility', 'bad-int', 2, 'com.example.BadType'),
          (NULL, 0, 2, 'com.example.NullService');
        """,
      ],
    )

    let snapshot = try TCCDatabase.readSnapshot(at: dbURL)
    #expect(snapshot.entries.count == 2)
    #expect(snapshot.unrecognized.count == 3)

    let expectedEntry = TCCEntry(
      service: .fullDiskAccess,
      kind: .path,
      auth: .allowed,
      client: "/opt/missing/bin",
    )
    #expect(snapshot.entries.contains(expectedEntry))

    let hasUnknownService = snapshot.unrecognized.contains { row in
      row.serviceKey == "kTCCServiceFutureUnknown"
        && row.reason == "unknown service, client kind, or auth value"
    }
    let hasBadInt = snapshot.unrecognized.contains { row in
      row.clientType == "bad-int"
        && row.reason == "client_type and auth_value must be integer columns"
    }
    let hasNullService = snapshot.unrecognized.contains { row in
      row.serviceKey == "NULL" && row.reason == "service and client must be text columns"
    }
    #expect(hasUnknownService)
    #expect(hasBadInt)
    #expect(hasNullService)
  }

  @Test("LaunchServices parser matches whole identifiers and ignores prefix collisions")
  internal func launchServicesExactMatch() {
    let dump = """
      bundle id: 100
      identifier: com.example.app.helper (0x80001234)
        identifier: com.example.standalone
      identifier:
      not-identifier: com.example.ignored
      """
    let registered = LaunchServices.parseRegisteredBundleIDs(from: dump)
    #expect(registered == ["com.example.app.helper", "com.example.standalone"])
    #expect(!registered.contains("com.example.app"))
  }

  @Test("BundleIndex scans XML and binary Info.plist files plus wildcard extra globs")
  internal func bundleIndexScanning() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let appsRoot = tempDir.appendingPathComponent("Apps", isDirectory: true)
    let firstPlistDir = appsRoot.appendingPathComponent("Alpha.app/Contents", isDirectory: true)
    try FileManager.default.createDirectory(at: firstPlistDir, withIntermediateDirectories: true)
    let xmlData = try PropertyListSerialization.data(
      fromPropertyList: [
        "CFBundleIdentifier": "com.example.alpha",
        "CFBundleName": "Alpha App",
      ],
      format: .xml,
      options: 0,
    )
    try xmlData.write(to: firstPlistDir.appendingPathComponent("Info.plist"))

    let extraAppDir = tempDir.appendingPathComponent(
      "extra/v1/claude.app/Contents",
      isDirectory: true,
    )
    try FileManager.default.createDirectory(at: extraAppDir, withIntermediateDirectories: true)
    let binaryData = try PropertyListSerialization.data(
      fromPropertyList: [
        "CFBundleIdentifier": "com.anthropic.claude-code",
        "CFBundleDisplayName": "Claude Code",
      ],
      format: .binary,
      options: 0,
    )
    try binaryData.write(to: extraAppDir.appendingPathComponent("Info.plist"))

    let index = BundleIndex.scan(
      roots: [appsRoot],
      extraGlobs: ["~/extra/*/claude.app"],
      homeDirectory: tempDir,
    )
    #expect(index.carrier(for: "com.example.alpha")?.name == "Alpha App")
    #expect(index.carrier(for: "com.anthropic.claude-code")?.name == "Claude Code")
    #expect(!index.contains("com.example.missing"))
  }

  @Test("TCCPolicy loads neutral default when missing and parses JSON config")
  internal func policyLoading() throws {
    let tempDir = try Self.makeTempDirectory()
    defer { try? FileManager.default.removeItem(at: tempDir) }

    let missingURL = tempDir.appendingPathComponent("missing.json")
    #expect(try TCCPolicy.load(from: missingURL, allowMissing: true) == .neutral)

    let configURL = tempDir.appendingPathComponent("config.json")
    let rawJSON = """
      {
        "keepPrefixes": ["com.example.mdm."],
        "keepBundleIds": ["com.example.helper"],
        "extraAppGlobs": ["~/Custom/*.app"]
      }
      """
    try Data(rawJSON.utf8).write(to: configURL)

    let loaded = try TCCPolicy.load(from: configURL, allowMissing: false)
    #expect(loaded.keepPrefixes == ["com.example.mdm."])
    #expect(loaded.keepBundleIDs == ["com.example.helper"])
    #expect(loaded.extraAppGlobs == ["~/Custom/*.app"])
  }

  @Test("TCCAuditor classifies system, live, hidden-orphan, and policy-kept bundles")
  internal func auditorClassifiesBundleAndPolicyVerdicts() {
    let liveApp = AppBundle(
      bundleID: "com.example.live",
      name: "LiveApp",
      path: URL(fileURLWithPath: "/Applications/LiveApp.app"),
    )
    let auditor = TCCAuditor(
      index: BundleIndex(byID: [liveApp.bundleID: liveApp]),
      isRegistered: { $0 == "com.example.registered" },
      pathExists: { _ in false },
      policy: TCCPolicy(keepPrefixes: ["com.mdm."], keepBundleIDs: ["com.keep.exact"]),
    )

    let systemBundle = TCCEntry(
      service: .fullDiskAccess, kind: .bundleID, auth: .allowed, client: "com.apple.Terminal",
    )
    let liveEntry = TCCEntry(
      service: .accessibility, kind: .bundleID, auth: .allowed, client: "com.example.live",
    )
    let orphanEntry = TCCEntry(
      service: .accessibility, kind: .bundleID, auth: .denied, client: "com.example.orphan",
    )
    let mdmEntry = TCCEntry(
      service: .accessibility, kind: .bundleID, auth: .allowed, client: "com.mdm.agent",
    )
    let keepEntry = TCCEntry(
      service: .accessibility, kind: .bundleID, auth: .allowed, client: "com.keep.exact",
    )

    let verdicts = auditor.classify(
      entries: [systemBundle, liveEntry, orphanEntry, mdmEntry, keepEntry]
    )
    #expect(verdicts.contains(.system(systemBundle)))
    #expect(verdicts.contains(.live(liveEntry, name: "LiveApp")))
    #expect(verdicts.contains(.hiddenOrphan(orphanEntry)))
    #expect(verdicts.contains(.policyKept(mdmEntry, reason: "company-managed identity")))
    #expect(verdicts.contains(.policyKept(keepEntry, reason: "known-keep identity")))
    #expect(auditor.actionable(from: verdicts).isEmpty)
  }

  @Test("TCCAuditor classifies path entries and refuses ambiguous display names")
  internal func auditorClassifiesPathAndAmbiguousVerdicts() {
    let auditor = TCCAuditor(
      index: BundleIndex(byID: [:]),
      isRegistered: { _ in false },
      pathExists: { $0 == "/usr/local/bin/tool" },
    )

    let systemPath = TCCEntry(
      service: .fullDiskAccess, kind: .path, auth: .allowed, client: "/System/bin/foo",
    )
    let deadUnique = TCCEntry(
      service: .developerTool, kind: .path, auth: .allowed, client: "/old/unique-bin",
    )
    let liveTool = TCCEntry(
      service: .developerTool, kind: .path, auth: .allowed, client: "/usr/local/bin/tool",
    )
    let deadAmbiguous = TCCEntry(
      service: .developerTool, kind: .path, auth: .allowed, client: "/old/path/tool",
    )

    let verdicts = auditor.classify(entries: [systemPath, deadUnique, liveTool, deadAmbiguous])
    #expect(verdicts.contains(.system(systemPath)))
    #expect(verdicts.contains(.deadPath(deadUnique, name: "unique-bin")))
    #expect(verdicts.contains(.live(liveTool, name: "tool")))
    #expect(verdicts.contains(.nameAmbiguous(deadAmbiguous, name: "tool", occurrences: 2)))
    #expect(
      auditor.actionable(from: verdicts)
        == [ActionableDeadPath(entry: deadUnique, name: "unique-bin")]
    )
  }
}
