import Foundation
import Testing

@testable import MeerkatKit

struct LaunchJobTests {
    // MARK: Labels

    /// No label reaches launchctl as an option or splits its target path.
    @Test(arguments: ["", "-k", "--help", "../x", "a/b", ".", "..", "has space", "naïve", "a;b", "$(x)"])
    func hostileLabelsAreRefused(_ text: String) {
        #expect(LaunchLabel(text) == nil)
    }

    @Test func oversizedLabelsAreRefused() {
        #expect(LaunchLabel(String(repeating: "a", count: LaunchLabel.maxBytes)) != nil)
        #expect(LaunchLabel(String(repeating: "a", count: LaunchLabel.maxBytes + 1)) == nil)
    }

    @Test(arguments: ["com.apple.Finder", "TC3Q7MAJXF.com.adguard.Helper", "org.nix-community.home.x_y", "a+b"])
    func labelsInUseAreAccepted(_ text: String) {
        #expect(LaunchLabel(text)?.rawValue == text)
    }

    @Test func domainsRoundTripAsLaunchctlNamesThem() throws {
        let encoder = JSONEncoder()
        encoder.outputFormatting = .withoutEscapingSlashes
        for domain in LaunchDomain.all(uid: 501) {
            let encoded = try encoder.encode(domain)
            #expect(String(decoding: encoded, as: UTF8.self) == "\"\(domain.target)\"")
            #expect(try JSONDecoder().decode(LaunchDomain.self, from: encoded) == domain)
        }
        #expect(throws: DecodingError.self) {
            try JSONDecoder().decode(LaunchDomain.self, from: Data(#""gui/x""#.utf8))
        }
    }

    // MARK: launchctl print

    /// Recorded from `launchctl print gui/501` on macOS 27.2, cut to a few
    /// rows of each block and the lines around them.
    static let recorded = """
        gui/501 = {
        \ttype = login
        \thandle = 100020
        \tenvironment = {
        \t\tSSH_AUTH_SOCK => /private/tmp/com.apple.launchd.x/Listeners
        \t}

        \tservices = {
        \t\t   56408      - \tcom.town.TownAssistantMac-sparkle-progress
        \t\t       0      0 \tcom.apple.unmountassistant.useragent
        \t\t       0      1 \tcom.example.failed
        \t\t       0    -15 \tcom.example.terminated
        \t\t   67843   (pe) \tcom.example.idle
        \t\t       0   (jt) \tcom.example.jetsammed
        \t\t       0   (zz) \tcom.example.unknown-reason
        \t}

        \tdisabled services = {
        \t\t"com.example.off" => disabled
        \t\t"com.example.on" => enabled
        \t}

        \tproperties = gui | gui login
        }
        """

    @Test func printParsesBothBlocks() throws {
        let report = Launchctl.DomainReport.parse(Self.recorded)
        let services = try #require(report.services)
        #expect(services.count == 7)
        #expect(services[label("com.town.TownAssistantMac-sparkle-progress")] == .loaded(pid: 56408, lastExit: nil))
        #expect(services[label("com.apple.unmountassistant.useragent")] == .loaded(pid: nil, lastExit: .status(0)))
        #expect(services[label("com.example.failed")] == .loaded(pid: nil, lastExit: .status(1)))
        #expect(services[label("com.example.terminated")] == .loaded(pid: nil, lastExit: .signal(15)))
        // The memory manager's reasons, in place of a status, keep the job.
        #expect(services[label("com.example.idle")] == .loaded(pid: 67843, lastExit: .idleExit))
        #expect(services[label("com.example.jetsammed")] == .loaded(pid: nil, lastExit: .jetsam))
        #expect(services[label("com.example.unknown-reason")] == .loaded(pid: nil, lastExit: .reason("zz")))
        #expect(report.overrides == [label("com.example.off"): true, label("com.example.on"): false])
        #expect(report.skippedRows == 0)
    }

    /// A release that changes the format degrades the listing, never fails
    /// it: a missing block is nil, a row that no longer parses is skipped and
    /// counted, and the rest still parse.
    @Test func mangledPrintDegrades() throws {
        let mangled = Self.recorded
            .replacingOccurrences(of: "\tdisabled services = {", with: "\tdisabled = {")
            .replacingOccurrences(of: "       0      1 \t", with: "       x      1 \t")
            .replacingOccurrences(of: "com.example.terminated", with: "-k")
            // A reason that isn't a short code of letters.
            .replacingOccurrences(of: "(zz)", with: "(z;z)")
        let report = Launchctl.DomainReport.parse(mangled)
        #expect(report.services?.count == 4)
        #expect(report.overrides == nil)
        #expect(report.skippedRows == 3)
        #expect(Launchctl.DomainReport.parse("").services == nil)
        // A block that never closes is not read as running to the end.
        #expect(Launchctl.DomainReport.parse("x = {\n\tservices = {\n\t\t1 - a.b\n").services == nil)
    }

    /// launchd's own report of `system` parses fully on the Mac running the
    /// test, so a release that changes `print` fails here first.
    @Test func thisMacsSystemDomainParses() async throws {
        let report = try await Launchctl.domain(.system)
        #expect((report.services?.count ?? 0) > 0)
        #expect(report.overrides != nil)
        #expect(report.skippedRows == 0)
    }

    /// Every domain visible to the current user parses with zero skipped rows
    /// on this host, catching launchctl format drift across all domains.
    @Test func thisMacsUserDomainsParse() async throws {
        for domain in LaunchDomain.all(uid: getuid()) {
            let report = try await Launchctl.domain(domain)
            #expect(report.services != nil, "missing services block for \(domain.target)")
            #expect(report.overrides != nil, "missing disabled services block for \(domain.target)")
            #expect(report.skippedRows == 0, "skipped \(report.skippedRows) rows for \(domain.target)")
        }
    }

    /// Adversarial inputs (CRLF, trailing spaces, extreme integers, truncated
    /// blocks, embedded NULs, long junk) never crash or loop.
    @Test func adversarialPrintInputsNeverCrash() {
        let crlf = Self.recorded.replacingOccurrences(of: "\n", with: "\r\n")
        let crlfReport = Launchctl.DomainReport.parse(crlf)
        #expect(crlfReport.services?.count == 7 && crlfReport.overrides?.count == 2 && crlfReport.skippedRows == 0)

        let hostile: [String] = [
            "\tservices = {\n\t\t-1 - a.b\n\t\t999999999999999999999 - a.b\n\t\t0 -2147483648 a.b\n\t\t0 () a.b\n\t\t0 (toolongreason) a.b\n\t\t0 (a) \0bad\n\t}\n",
            "\tdisabled services = {\n\t\t\"\" => disabled\n\t\t\"a.b\" => maybe\n\t\t\"a.b\" => disabled => extra\n\t\tnoquotes => enabled\n\t}\n",
            String(repeating: "\tservices = {\n", count: 200),
            String(repeating: "\t}\n", count: 200),
            "\tservices = {   \r\n\t\t0 - a.b\r\n\t}   \r\n",
        ]
        for sample in hostile {
            let report = Launchctl.DomainReport.parse(sample)
            #expect(report.skippedRows >= 0)
        }
    }

    /// Reading a FIFO fails immediately as non-regular instead of blocking.
    @Test func readingAFIFONeverBlocks() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("meerkat-fifo-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let fifo = folder.appendingPathComponent("trap.plist").path
        #expect(mkfifo(fifo, 0o600) == 0)
        let result = LaunchJobs.read(fifo)
        guard case .failure(let problem) = result else {
            Issue.record("expected FIFO read to fail")
            return
        }
        #expect(problem.reason == "is not a regular file")
    }

    @Test func aMissingJobIsNotLoaded() async throws {
        let id = LaunchJobID(domain: .system, label: label("com.gkze.meerkat.test.absent.\(UUID().uuidString)"))
        #expect(try await Launchctl.isLoaded(id) == false)
    }

    // MARK: Plists

    @Test func aPlistDefinesItsJob() throws {
        let plist = try xml([
            "Label": "com.example.agent", "ProgramArguments": ["/usr/bin/true", "--token", "secret"],
            "RunAtLoad": true, "KeepAlive": ["SuccessfulExit": false], "StandardOutPath": "/tmp/out.log",
            "StartInterval": 300, "MachServices": ["com.example.agent": true],
        ])
        let found = try LaunchJobs.parse(
            plist, at: "/x/com.example.other.plist", daemon: false, origin: .mine, uid: 501
        ).get()
        #expect(found.map(\.id) == [LaunchJobID(domain: .gui(501), label: label("com.example.agent"))])
        let definition = try #require(found.first?.definition)
        #expect(definition.program == "/usr/bin/true")
        #expect(definition.arguments == ["--token", "secret"])
        #expect(
            definition.starts
                == .init(runAtLoad: true, keepAlive: .conditional, interval: 300, onDemand: true))
        #expect(definition.standardOut == "/tmp/out.log" && definition.standardError == nil)
        #expect(!definition.disabled && found.first?.origin == .mine)
        #expect(definition.format == .xml && definition.nameMismatch)
        #expect(definition.withoutArguments.arguments == nil)
    }

    @Test func sessionTypesChooseTheDomains() throws {
        func domains(_ types: Any?, daemon: Bool = false) throws -> [LaunchDomain] {
            var keys: [String: Any] = ["Label": "a.b", "Program": "/usr/bin/true"]
            keys["LimitLoadToSessionType"] = types
            return try LaunchJobs.parse(xml(keys), at: "/x/a.b.plist", daemon: daemon, origin: .agent, uid: 7).get()
                .map(\.id.domain)
        }
        #expect(try domains(nil) == [.gui(7)])
        #expect(try domains("Background") == [.user(7)])
        #expect(try domains(["Background", "Aqua"]) == [.gui(7), .user(7)])
        #expect(try domains(["Aqua"], daemon: true) == [.system])
        #expect(throws: LaunchJobs.Problem.self) { try domains(["LoginWindow"]) }
    }

    @Test func binaryPlistsAreRead() throws {
        let data = try PropertyListSerialization.data(
            fromPropertyList: ["Label": "a.b", "Program": "/bin/x", "Disabled": true], format: .binary, options: 0)
        let definition = try #require(
            try LaunchJobs.parse(data, at: "/x/a.b.plist", daemon: true, origin: .daemon, uid: 0).get().first?
                .definition)
        #expect(definition.format == .binary && definition.disabled && !definition.nameMismatch)
    }

    @Test func plistsThatAreNotJobsAreProblems() throws {
        let cases: [Data] = [
            Data("not a plist".utf8), try xml(["Program": "/bin/x"]), try xml(["Label": "-k"]),
            try PropertyListSerialization.data(fromPropertyList: ["a"], format: .xml, options: 0),
        ]
        for data in cases {
            #expect(throws: LaunchJobs.Problem.self) {
                try LaunchJobs.parse(data, at: "/x/y.plist", daemon: false, origin: .mine, uid: 1).get()
            }
        }
    }

    // MARK: The listing

    @Test func theListingJoinsFilesAndLaunchd() throws {
        let gui = LaunchDomain.gui(501)
        let found = [
            found("com.example.running", gui), found("com.example.idle", gui), found("com.example.off", gui),
            found("com.example.daemon", .system),
        ]
        let report = Launchctl.DomainReport(
            services: [
                label("com.example.running"): .loaded(pid: 42, lastExit: nil),
                label("com.example.submitted"): .loaded(pid: nil, lastExit: .status(0)),
            ],
            overrides: [label("com.example.off"): true], skippedRows: 1)
        let list = LaunchJobs.assemble(
            found,
            reports: [
                gui: .success(report), .user(501): .success(.init(services: [:], overrides: [:], skippedRows: 0)),
                .system: .failure(Launchctl.Failure.timedOut(["print", "system"])),
            ],
            own: [], loginItem: { _ in .allowed })
        let jobs = Dictionary(uniqueKeysWithValues: list.jobs.map { ($0.id.label.rawValue, $0) })
        #expect(jobs["com.example.running"]?.loaded.pid == 42)
        #expect(jobs["com.example.idle"]?.loaded == .notLoaded)
        #expect(jobs["com.example.idle"]?.override == .notSet)
        #expect(jobs["com.example.off"]?.disablement == .disabledByOverride)
        #expect(jobs["com.example.submitted"]?.definition == nil)
        #expect(jobs["com.example.submitted"]?.loginItem == .notApplicable)
        #expect(jobs["com.example.daemon"]?.loaded == .unknown)
        #expect(jobs["com.example.daemon"]?.disablement == .unknown)
        #expect(list.jobs.map(\.id) == list.jobs.map(\.id).sorted())
        #expect(list.problems.count == 2)
        #expect(list.problems.contains { $0.contains("1 rows of launchctl print gui/501") })
        #expect(list.problems.contains { $0.contains("system's state unknown") })
    }

    /// The override wins over the plist's `Disabled` key, both ways, and an
    /// override that could not be read leaves the answer unknown.
    @Test func disablementFollowsTheOverrideThenThePlist() {
        func disablement(_ override: LaunchJob.Override, plistDisabled: Bool) -> LaunchJob.Disablement {
            let definition = LaunchDefinition(
                path: "/x/a.b.plist", format: .xml, program: nil, arguments: nil, starts: .init(),
                disabled: plistDisabled, nameMismatch: false)
            return LaunchJob(
                id: LaunchJobID(domain: .gui(501), label: label("a.b")), origin: .mine, definition: definition,
                loaded: .notLoaded, override: override, loginItem: .notListed
            ).disablement
        }
        #expect(disablement(.notSet, plistDisabled: false) == .enabled)
        #expect(disablement(.notSet, plistDisabled: true) == .disabledByPlist)
        #expect(disablement(.enabled, plistDisabled: true) == .enabledByOverride(plistSaysDisabled: true))
        #expect(disablement(.disabled, plistDisabled: false) == .disabledByOverride)
        #expect(disablement(.unknown, plistDisabled: true) == .unknown)
        #expect(disablement(.unknown, plistDisabled: true).isDisabled == nil)
        #expect(disablement(.enabled, plistDisabled: true).isDisabled == false)
    }

    @Test func aLabelDefinedTwiceListsTheFirst() {
        let gui = LaunchDomain.gui(501)
        let list = LaunchJobs.assemble(
            [found("a.b", gui, path: "/first/a.b.plist"), found("a.b", gui, path: "/second/a.b.plist")],
            reports: [gui: .success(.init(services: [:], overrides: [:], skippedRows: 0))],
            own: [], loginItem: { _ in .notListed })
        #expect(list.jobs.map { $0.definition?.path } == ["/first/a.b.plist"])
        #expect(list.problems.count == 1)
    }

    /// Meerkat's own by label wherever it is; the folder's otherwise; and a
    /// job without a plist is Apple's or an app's by its label.
    @Test func originComesFromTheFolderOrTheLabel() {
        let gui = LaunchDomain.gui(501)
        let report = Launchctl.DomainReport(
            services: [
                label("com.gkze.meerkat.daemon"): .loaded(pid: 1, lastExit: nil),
                label("com.apple.Finder"): .loaded(pid: 2, lastExit: nil),
                label("application.com.apple.Terminal.1.2"): .loaded(pid: 3, lastExit: nil),
                label("com.example.helper"): .loaded(pid: 4, lastExit: nil),
            ],
            overrides: [:], skippedRows: 0)
        let list = LaunchJobs.assemble(
            [found("com.example.agent", gui, origin: .agent)], reports: [gui: .success(report)],
            own: [label("com.gkze.meerkat.daemon")], loginItem: { _ in .allowed })
        let origins = Dictionary(uniqueKeysWithValues: list.jobs.map { ($0.id.label.rawValue, $0.origin) })
        #expect(
            origins == [
                "com.gkze.meerkat.daemon": .meerkat, "com.apple.Finder": .macOS,
                "application.com.apple.Terminal.1.2": .macOS, "com.example.helper": .app, "com.example.agent": .agent,
            ])
        #expect(LaunchJob.Origin.allCases.filter(\.isThirdParty) == [.mine, .agent, .daemon, .app, .meerkat])
    }

    /// A plist in the user's folder cannot make one of Apple's jobs look
    /// like the user's, and so changeable: not by shadowing a /System plist
    /// with the same label, nor by taking an Apple label for a job loaded
    /// without one.
    @Test func aUsersPlistDoesNotMakeApplesJobTheirs() {
        let gui = LaunchDomain.gui(501)
        let list = LaunchJobs.assemble(
            [
                found("com.example.shadow", gui, path: "/Users/u/Library/LaunchAgents/s.plist", origin: .mine),
                found("com.example.shadow", gui, path: "/System/Library/LaunchAgents/s.plist", origin: .macOS),
                found("com.apple.cloudd", gui, path: "/Users/u/Library/LaunchAgents/c.plist", origin: .mine),
            ],
            reports: [gui: .success(.init(services: [:], overrides: [:], skippedRows: 0))],
            own: [], loginItem: { _ in .notListed })
        let origins = Dictionary(uniqueKeysWithValues: list.jobs.map { ($0.id.label.rawValue, $0.origin) })
        #expect(origins == ["com.example.shadow": .macOS, "com.apple.cloudd": .macOS])
    }

    @Test func startsSummarizesTheTriggers() {
        typealias Starts = LaunchDefinition.Starts
        #expect(Starts().summary == "Only when started")
        #expect(Starts(runAtLoad: true, keepAlive: .always).summary == "At load, kept alive")
        #expect(Starts(interval: 3600).summary == "Every 1 h")
        #expect(Starts(interval: 300).summary == "Every 5 min")
        #expect(Starts(interval: 45).summary == "Every 45 s")
        #expect(
            Starts(onCalendar: true, onFileChange: true, onDemand: true).summary
                == "On a schedule, when files change, on demand")
        #expect(Starts(keepAlive: .conditional).summary == "Kept alive on conditions")
    }

    /// SIGTERM is how launchd stops a job, so it is not a failure; any other
    /// signal or a nonzero status is.
    @Test func aFailureIsNotAStop() {
        #expect(!LaunchJob.LastExit.status(0).isFailure)
        #expect(LaunchJob.LastExit.status(78).isFailure)
        #expect(!LaunchJob.LastExit.signal(SIGTERM).isFailure)
        #expect(LaunchJob.LastExit.signal(SIGKILL).isFailure)
        #expect(!LaunchJob.LastExit.jetsam.isFailure && !LaunchJob.LastExit.idleExit.isFailure)
        #expect(!LaunchJob.LastExit.reason("zz").isFailure)
    }

    /// The whole Mac lists without root, and nothing it cannot read fails
    /// the listing.
    @Test func thisMacLists() async {
        let list = await LaunchJobs.read(own: [])
        #expect(
            list.jobs.contains {
                $0.id.domain == .system && $0.origin == .macOS && $0.definition?.path.hasPrefix("/System/") == true
            })
    }

    // MARK: Helpers

    private func label(_ text: String) -> LaunchLabel {
        guard let label = LaunchLabel(text) else {
            Issue.record("not a label: \(text)")
            return LaunchLabel("invalid")!
        }
        return label
    }

    private func found(
        _ text: String, _ domain: LaunchDomain, path: String? = nil, origin: LaunchJob.Origin = .mine
    ) -> LaunchJobs.Found {
        LaunchJobs.Found(
            id: LaunchJobID(domain: domain, label: label(text)), origin: origin,
            definition: LaunchDefinition(
                path: path ?? "/x/\(text).plist", format: .xml, program: "/usr/bin/true", arguments: [],
                starts: .init(), disabled: false, nameMismatch: false))
    }

    private func xml(_ keys: [String: Any]) throws -> Data {
        try PropertyListSerialization.data(fromPropertyList: keys, format: .xml, options: 0)
    }
}

/// The one query every surface filters, sorts and counts with.
struct LaunchJobQueryTests {
    private func job(
        _ text: String, _ domain: LaunchDomain = .gui(501), origin: LaunchJob.Origin = .mine,
        loaded: LaunchJob.Loaded = .notLoaded, override: LaunchJob.Override = .notSet, program: String? = nil
    ) -> LaunchJob {
        let definition = program.map {
            LaunchDefinition(
                path: "/x/\(text).plist", format: .xml, program: $0, arguments: nil, starts: .init(), disabled: false,
                nameMismatch: false)
        }
        return LaunchJob(
            id: LaunchJobID(domain: domain, label: LaunchLabel(text)!), origin: origin, definition: definition,
            loaded: loaded, override: override, loginItem: .notApplicable)
    }

    private var jobs: [LaunchJob] {
        [
            job("b.mine", loaded: .loaded(pid: 30, lastExit: nil), program: "/usr/bin/sync"),
            job("a.mine", loaded: .loaded(pid: nil, lastExit: .status(1))),
            job("c.daemon", .system, origin: .daemon, loaded: .loaded(pid: 10, lastExit: nil)),
            job("com.apple.x", .system, origin: .macOS, loaded: .loaded(pid: 20, lastExit: nil)),
            job("d.off", override: .disabled),
        ]
    }

    @Test func filtersCombine() {
        func labels(_ query: LaunchJobQuery) -> [String] { query.apply(jobs).map(\.id.label.rawValue) }
        #expect(labels(.init()) == ["a.mine", "b.mine", "c.daemon", "com.apple.x", "d.off"])
        #expect(labels(.init(scope: .thirdParty)) == ["a.mine", "b.mine", "c.daemon", "d.off"])
        #expect(labels(.init(scope: .macOS)) == ["com.apple.x"])
        #expect(labels(.init(domain: .system)) == ["c.daemon", "com.apple.x"])
        #expect(labels(.init(loadedOnly: true)) == ["a.mine", "b.mine", "c.daemon", "com.apple.x"])
        // The label or the program, ignoring case and surrounding spaces.
        #expect(labels(.init(search: " SYNC ")) == ["b.mine"])
        #expect(labels(.init(search: "DAEMON")) == ["c.daemon"])
        #expect(labels(.init(scope: .thirdParty, domain: .system, loadedOnly: true)) == ["c.daemon"])
    }

    /// Each key orders as the app's column reads, reverse turns it round,
    /// and ties fall back to the domain and label, either way, so the order
    /// is stable.
    @Test func sortKeysAndReverse() {
        func labels(_ key: LaunchJobQuery.SortKey, ascending: Bool = true) -> [String] {
            LaunchJobQuery(sort: key, ascending: ascending).apply(jobs).map(\.id.label.rawValue)
        }
        #expect(labels(.pid) == ["c.daemon", "com.apple.x", "b.mine", "a.mine", "d.off"])
        #expect(labels(.pid, ascending: false) == ["a.mine", "d.off", "b.mine", "com.apple.x", "c.daemon"])
        #expect(labels(.loaded).prefix(3) == ["b.mine", "c.daemon", "com.apple.x"])
        #expect(labels(.exit).first == "a.mine")
        #expect(labels(.enabled).last == "d.off")
        #expect(labels(.domain) == ["a.mine", "b.mine", "d.off", "c.daemon", "com.apple.x"])
        #expect(labels(.kind) == ["c.daemon", "com.apple.x", "a.mine", "b.mine", "d.off"])
    }

    @Test func aListingCountsWhatItLeaves() {
        let listing = LaunchJobListing(
            LaunchJobList(jobs: jobs, problems: ["note"]), query: .init(scope: .thirdParty))
        #expect(listing.total == 5 && listing.jobs.count == 4 && listing.problems == ["note"])
        #expect(
            listing.counts
                == {
                    var counts = LaunchJobCounts()
                    counts.jobs = 4
                    counts.loaded = 3
                    counts.running = 2
                    counts.disabled = 1
                    counts.failed = 1
                    return counts
                }())
    }

    /// The query and the triggers' summary survive JSON as the CLI and MCP
    /// print them.
    @Test func encodesForTheCLIAndMCP() throws {
        let query = LaunchJobQuery(scope: .macOS, domain: .user, loadedOnly: true, search: "x", sort: .loginItem)
        let data = try JSONEncoder().encode(query)
        #expect(try JSONDecoder().decode(LaunchJobQuery.self, from: data) == query)
        #expect(String(decoding: data, as: UTF8.self).contains(#""scope":"macos""#))
        let starts = LaunchDefinition.Starts(runAtLoad: true, keepAlive: .always)
        let encoded = try JSONEncoder().encode(starts)
        #expect(String(decoding: encoded, as: UTF8.self).contains(#""summary":"At load, kept alive""#))
        #expect(try JSONDecoder().decode(LaunchDefinition.Starts.self, from: encoded) == starts)
    }
}
