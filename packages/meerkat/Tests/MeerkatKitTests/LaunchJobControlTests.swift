import Darwin
import Foundation
import Synchronization
import Testing

@testable import MeerkatKit

/// What `LaunchJobControl` refuses, does nothing for and runs, the same for
/// the app, the CLI and MCP; then one job taken through launchd for real.
struct LaunchJobControlTests {
    private func job(
        _ text: String = "com.example.agent", _ domain: LaunchDomain = .gui(501), origin: LaunchJob.Origin = .mine,
        loaded: LaunchJob.Loaded = .notLoaded, override: LaunchJob.Override = .notSet, plist: Bool = true,
        keepAlive: LaunchDefinition.KeepAlive = .never
    ) -> LaunchJob {
        let definition =
            plist
            ? LaunchDefinition(
                path: "/Users/u/Library/LaunchAgents/\(text).plist", format: .xml, program: "/bin/sleep",
                arguments: ["60"], starts: .init(keepAlive: keepAlive), disabled: false, nameMismatch: false)
            : nil
        return LaunchJob(
            id: LaunchJobID(domain: domain, label: LaunchLabel(text)!), origin: origin, definition: definition,
            loaded: loaded, override: override, loginItem: .notApplicable)
    }

    typealias Control = LaunchJobControl

    /// Meerkat's own, macOS's and the system domain's jobs refuse every
    /// operation, whatever their state.
    @Test(arguments: Control.Operation.allCases)
    func ownersRefuse(_ operation: Control.Operation) {
        let running = LaunchJob.Loaded.loaded(pid: 7, lastExit: nil)
        #expect(throws: Control.Refusal.meerkatsOwn(job(origin: .meerkat).id)) {
            try Control.plan(operation, for: job(origin: .meerkat, loaded: running))
        }
        #expect(throws: Control.Refusal.macOSs(job(origin: .macOS).id)) {
            try Control.plan(operation, for: job(origin: .macOS, loaded: running))
        }
        let daemon = job("com.example.agent", .system, origin: .daemon, loaded: running)
        #expect(throws: Control.Refusal.needsRoot(daemon.id)) { try Control.plan(operation, for: daemon) }
    }

    /// Each operation in each state: the command, or nothing to do, so a
    /// repeat is safe.
    @Test func plansFollowTheState() throws {
        let off = job()
        let idle = job(loaded: .loaded(pid: nil, lastExit: .status(0)))
        let running = job(loaded: .loaded(pid: 812, lastExit: nil))
        let target = "gui/501/com.example.agent"
        #expect(try Control.plan(.load, for: off) == .run(["bootstrap", "gui/501", off.definition!.path]))
        #expect(try Control.plan(.load, for: idle) == .nothingToDo)
        #expect(try Control.plan(.unload, for: running) == .run(["bootout", target]))
        #expect(try Control.plan(.unload, for: off) == .nothingToDo)
        #expect(try Control.plan(.start, for: idle) == .run(["kickstart", target]))
        #expect(try Control.plan(.start, for: running) == .nothingToDo)
        #expect(try Control.plan(.restart, for: running) == .run(["kickstart", "-k", target]))
        #expect(try Control.plan(.stop, for: running) == .run(["kill", "SIGTERM", target]))
        #expect(try Control.plan(.stop, for: idle) == .nothingToDo)
        #expect(try Control.plan(.disable, for: idle) == .run(["disable", target]))
        #expect(try Control.plan(.disable, for: job(override: .disabled)) == .nothingToDo)
        #expect(try Control.plan(.enable, for: job(override: .disabled)) == .run(["enable", target]))
        #expect(try Control.plan(.enable, for: idle) == .nothingToDo)
        #expect(throws: Control.Refusal.notLoaded(off.id, .start)) { try Control.plan(.start, for: off) }
        #expect(throws: Control.Refusal.disabled(off.id)) { try Control.plan(.load, for: job(override: .disabled)) }
        let app = job(origin: .app, plist: false)
        #expect(throws: Control.Refusal.noPlist(app.id)) { try Control.plan(.load, for: app) }
        #expect(throws: Control.Refusal.stateUnknown(off.id)) { try Control.plan(.start, for: job(loaded: .unknown)) }
        #expect(throws: Control.Refusal.stateUnknown(off.id)) { try Control.plan(.enable, for: job(override: .unknown)) }
        #expect(throws: Control.Refusal.stateUnknown(off.id)) { try Control.plan(.disable, for: job(override: .unknown)) }
    }

    /// A change runs launchctl once and reports the job as read after;
    /// nothing to do runs nothing.
    @Test func performRunsThenReadsBack() async throws {
        let ran = Mutex<[[String]]>([])
        let state = Mutex(job(loaded: .loaded(pid: 812, lastExit: nil), keepAlive: .always))
        let control = Control(
            read: { LaunchJobList(jobs: [state.withLock { $0 }], problems: []) },
            launchctl: { arguments in
                ran.withLock { $0.append(arguments) }
                // KeepAlive: launchd runs it again under a new pid.
                state.withLock { $0.loaded = .loaded(pid: 900, lastExit: .signal(SIGTERM)) }
            }, settle: .seconds(1))
        let label = LaunchLabel("com.example.agent")!
        let stop = try await control.perform(.stop, label: label)
        #expect(
            stop.changed && stop.confirmed && stop.job?.loaded.pid == 900 && stop.note?.contains("KeepAlive") == true
                && stop.remedy == .unload)
        #expect(ran.withLock { $0 } == [["kill", "SIGTERM", "gui/501/com.example.agent"]])
        let start = try await control.perform(.start, label: label)
        #expect(!start.changed && ran.withLock { $0.count } == 1)
        await #expect(throws: Control.Refusal.notFound(LaunchLabel("com.example.none")!)) {
            try await control.perform(.start, label: LaunchLabel("com.example.none")!)
        }
    }

    /// launchctl succeeding is not the change: when launchd doesn't show it
    /// before `settle` runs out, the change says it is unconfirmed, with the
    /// state as launchd reports it.
    @Test func aReadBackThatNeverShowsTheChangeIsUnconfirmed() async throws {
        let idle = job(loaded: .loaded(pid: 812, lastExit: nil))
        let control = Control(
            read: { LaunchJobList(jobs: [idle], problems: []) }, launchctl: { _ in }, settle: .milliseconds(300))
        let stop = try await control.perform(.stop, label: idle.id.label)
        #expect(stop.changed && !stop.confirmed && stop.job?.loaded.pid == 812)
        #expect(stop.note?.contains("didn't show the change") == true && stop.remedy == nil)
    }

    /// kickstart waits out launchd's respawn throttle, 10 s by default, so
    /// a restart soon after a start is not taken for a hang.
    @Test func kickstartOutlastsTheThrottle() {
        #expect(Launchctl.deadline(for: ["kickstart", "-k", "gui/501/a.b"]) >= 10 + Launchctl.timeout)
        #expect(Launchctl.deadline(for: ["bootout", "gui/501/a.b"]) == Launchctl.timeout)
    }

    @Test func aLabelInTwoDomainsNeedsOne() async throws {
        let list = LaunchJobList(jobs: [job(), job("com.example.agent", .user(501))], problems: [])
        let label = LaunchLabel("com.example.agent")!
        #expect(throws: Control.Refusal.ambiguous(label, [.gui, .user])) {
            try Control.find(label, domain: nil, in: list)
        }
        #expect(try Control.find(label, domain: .user, in: list).id.domain == .user(501))
    }

    /// Over MCP, arguments after the program can hold secrets.
    @Test func aChangeForMCPHasNoArguments() {
        let change = Control.Change(operation: .start, id: job().id, changed: true, job: job())
        #expect(change.withoutArguments.job?.definition?.arguments == nil)
        #expect(change.withoutArguments.job?.definition?.program == "/bin/sleep")
    }

    // MARK: - launchd itself

    /// The user's GUI domain, which exists only while the user is logged in
    /// at the console.
    static let guiDomain: LaunchDomain = .gui(getuid())
    static var hasGUIDomain: Bool {
        let print = Foundation.Process()
        print.executableURL = URL(fileURLWithPath: Launchctl.path)
        print.arguments = ["print", guiDomain.target]
        print.standardOutput = FileHandle.nullDevice
        print.standardError = FileHandle.nullDevice
        guard (try? print.run()) != nil else { return false }
        print.waitUntilExit()
        return print.terminationStatus == 0
    }

    /// A job loaded from a plist in a temporary folder (bootstrap takes any
    /// path), taken through every operation and booted out at the end: the
    /// arguments the plans make are the ones launchd takes. One fixed label,
    /// since launchd keeps an enable or disable override for a label after
    /// the job is gone: a new label each run would add one every time.
    @Test(.enabled(if: hasGUIDomain), .timeLimit(.minutes(1)))
    func aJobGoesThroughLaunchd() async throws {
        let label = try #require(LaunchLabel("com.gkze.meerkat.test.launch-job-control"))
        let id = LaunchJobID(domain: Self.guiDomain, label: label)
        // A run that failed part way may have left it loaded.
        try await Launchctl.run(["bootout", id.target], accepting: [0, 3, 5, Launchctl.notFoundStatus])
        try await Launchctl.run(["enable", id.target])
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("meerkat-launchd-\(UUID())")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let path = folder.appendingPathComponent("\(label).plist").path
        let plist: [String: Any] = ["Label": label.rawValue, "ProgramArguments": ["/bin/sleep", "60"]]
        try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(
            to: URL(fileURLWithPath: path))
        let definition = LaunchDefinition(
            path: path, format: .xml, program: "/bin/sleep", arguments: ["60"], starts: .init(), disabled: false,
            nameMismatch: false)
        // The job as the listing would show it, from launchd's own report.
        let control = Control(
            read: {
                let report = try? await Launchctl.domain(Self.guiDomain)
                let loaded = report?.services.map { $0[label] ?? .notLoaded } ?? .unknown
                let override: LaunchJob.Override =
                    switch report?.overrides?[label] {
                    case true?: .disabled
                    case false?: .enabled
                    case nil: .notSet
                    }
                return LaunchJobList(
                    jobs: [
                        LaunchJob(
                            id: id, origin: .mine, definition: definition, loaded: loaded, override: override,
                            loginItem: .notApplicable)
                    ], problems: [])
            }, launchctl: { _ = try await Launchctl.run($0) })

        // Booted out and enabled again whatever happens below, so a failure
        // part way leaves no job running from a deleted folder.
        func cleanUp() async {
            _ = try? await Launchctl.run(["bootout", id.target], accepting: [0, 3, 5, Launchctl.notFoundStatus])
            _ = try? await Launchctl.run(["enable", id.target])
        }
        do {
            let load = try await control.perform(.load, label: label)
            #expect(load.changed && load.confirmed && load.job?.loaded.isLoaded == true)
            let start = try await control.perform(.start, label: label)
            let pid = try #require(start.job?.loaded.pid)
            let restart = try await control.perform(.restart, label: label)
            #expect(restart.job?.loaded.pid != nil && restart.job?.loaded.pid != pid)
            let stop = try await control.perform(.stop, label: label)
            #expect(stop.changed && stop.confirmed && stop.job?.loaded.pid == nil)
            let unload = try await control.perform(.unload, label: label)
            #expect(unload.job?.loaded == .notLoaded)
            let disable = try await control.perform(.disable, label: label)
            #expect(disable.job?.override == .disabled)
            await #expect(throws: Control.Refusal.disabled(id)) { try await control.perform(.load, label: label) }
            let enable = try await control.perform(.enable, label: label)
            #expect(enable.job?.override == .enabled)
        } catch {
            await cleanUp()
            throw error
        }
        await cleanUp()
    }
}
