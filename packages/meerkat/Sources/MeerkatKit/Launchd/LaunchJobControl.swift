import Darwin
import Foundation

/// Changing an existing launchd job: the one implementation the app's Launch
/// Jobs page, `meerkat jobs start …` and MCP's `jobs_*` tools call
/// (docs/design/launchd.md, "Operations"), so the three refuse the same jobs,
/// do nothing in the same states and report the same way.
///
/// Each change is planned from the job as a fresh listing shows it
/// (`plan`, pure), run through `Launchctl`, then read back: what is
/// reported is launchd's state after, not launchctl's exit status. Only the
/// user's own domains change; macOS's jobs, the system domain and
/// Meerkat's own jobs are refused (docs/design/launchd.md, "Harm model").
/// Defining a job, writing its plist, is not here.
public struct LaunchJobControl: Sendable {
    public enum Operation: String, Sendable, Codable, CaseIterable {
        /// `bootstrap` the job's plist into its domain.
        case load
        /// `bootout`: remove it from its domain, stopping its process.
        case unload
        /// Clear a disabled override, so it can load.
        case enable
        /// Set a disabled override: it stays unloadable until enabled.
        case disable
        /// `kickstart`: run it now.
        case start
        /// `kickstart -k`: end its process and run it again.
        case restart
        /// SIGTERM to its process. With KeepAlive, launchd runs it again.
        case stop

        /// "Load", for buttons and menus.
        public var title: String { rawValue.prefix(1).uppercased() + rawValue.dropFirst() }
    }

    /// Why a job can't be changed this way, in words a person can act on.
    public enum Refusal: Error, Equatable, CustomStringConvertible {
        case notFound(LaunchLabel)
        /// The label is in more than one domain: name one.
        case ambiguous(LaunchLabel, [LaunchDomain.Kind])
        case meerkatsOwn(LaunchJobID)
        case macOSs(LaunchJobID)
        /// The system domain, which only root changes.
        case needsRoot(LaunchJobID)
        /// launchd holds it with no plist Meerkat found, so there is nothing to load.
        case noPlist(LaunchJobID)
        /// Disabled jobs don't load.
        case disabled(LaunchJobID)
        /// Starting or restarting needs it loaded.
        case notLoaded(LaunchJobID, Operation)
        /// launchd's state for its domain could not be read.
        case stateUnknown(LaunchJobID)

        public var description: String {
            switch self {
            case .notFound(let label): "no job \(label)"
            case .ambiguous(let label, let kinds):
                "\(label) is in \(kinds.map(\.rawValue).joined(separator: " and ")): name the domain"
            case .meerkatsOwn(let id): "\(id) is Meerkat's own job: use `meerkat agent` or Settings"
            case .macOSs(let id): "\(id) is macOS's own job, which Meerkat doesn't change"
            case .needsRoot(let id): "\(id) is in the system domain, which only root can change"
            case .noPlist(let id): "\(id) was loaded without a plist Meerkat can find, so there is none to load"
            case .disabled(let id): "\(id) is disabled: enable it first"
            case .notLoaded(let id, let operation): "\(id) isn't loaded: load it before you \(operation.rawValue) it"
            case .stateUnknown(let id): "launchd's state for \(id) could not be read"
            }
        }
    }

    /// What a change did.
    public struct Change: Sendable, Equatable, Codable {
        public let operation: Operation
        public let id: LaunchJobID
        /// False when the job already was as asked, and nothing ran.
        public let changed: Bool
        /// Whether launchd showed the change before `settle` ran out. When
        /// it didn't (a process that ignores SIGTERM, launchd slow to
        /// record an override), `job` is launchd's state as last read, not
        /// proof the change took, and `note` says so.
        public let confirmed: Bool
        /// The job as the listing shows it after; nil when it is listed no
        /// more, as a job loaded without a plist is once unloaded.
        public let job: LaunchJob?
        /// What else a person should know, such as KeepAlive running a
        /// stopped job again.
        public let note: String?
        /// The operation that does what the person likely meant when this
        /// one could not: unload, for a KeepAlive job that was stopped. The
        /// app offers it in Stop's confirmation; `--json` and MCP report it.
        public let remedy: Operation?

        public init(
            operation: Operation, id: LaunchJobID, changed: Bool, confirmed: Bool = true, job: LaunchJob?,
            note: String? = nil, remedy: Operation? = nil
        ) {
            self.operation = operation
            self.id = id
            self.changed = changed
            self.confirmed = confirmed
            self.job = job
            self.note = note
            self.remedy = remedy
        }

        /// The change without arguments after the program, for MCP.
        public var withoutArguments: Change {
            Change(
                operation: operation, id: id, changed: changed, confirmed: confirmed, job: job?.withoutArguments,
                note: note, remedy: remedy)
        }
    }

    /// What to run for an operation the job allows.
    public enum Plan: Equatable, Sendable {
        /// The job already is as asked.
        case nothingToDo
        case run([String])
    }

    /// Reads every job, as the listing does.
    public let read: @Sendable () async -> LaunchJobList
    /// Optional fast-path read of one job during read-back; falls back to
    /// `read()` when nil.
    public let readOne: (@Sendable (LaunchJob) async -> LaunchJob?)?
    /// Runs launchctl with these arguments; throws when it fails.
    public let launchctl: @Sendable ([String]) async throws -> Void
    /// How long a read-back waits for launchd to show the change.
    public let settle: Duration

    public init(
        read: @escaping @Sendable () async -> LaunchJobList,
        readOne: (@Sendable (LaunchJob) async -> LaunchJob?)? = nil,
        launchctl: @escaping @Sendable ([String]) async throws -> Void, settle: Duration = .seconds(2)
    ) {
        self.read = read
        self.readOne = readOne
        self.launchctl = launchctl
        self.settle = settle
    }

    /// This Mac's launchd, with `own` as Meerkat's labels.
    public static func system(own: OwnJobs) -> LaunchJobControl {
        LaunchJobControl(
            read: { await LaunchJobs.read(own: own) },
            readOne: { await LaunchJobs.refresh($0) },
            launchctl: { _ = try await Launchctl.run($0) })
    }

    /// The job with `label`, in `domain` or the one domain that has it.
    public static func find(_ label: LaunchLabel, domain: LaunchDomain.Kind?, in list: LaunchJobList) throws(Refusal)
        -> LaunchJob
    {
        let jobs = list.jobs(labelled: label).filter { job in domain.map { job.id.domain.kind == $0 } ?? true }
        guard let job = jobs.first else { throw .notFound(label) }
        guard jobs.count == 1 else { throw .ambiguous(label, jobs.map(\.id.domain.kind)) }
        return job
    }

    /// What `operation` runs on `job`, or why it can't. Pure: the state it
    /// reads is the listing's.
    public static func plan(_ operation: Operation, for job: LaunchJob) throws(Refusal) -> Plan {
        let id = job.id
        switch job.origin {
        case .meerkat: throw .meerkatsOwn(id)
        case .macOS: throw .macOSs(id)
        case .daemon: throw .needsRoot(id)
        case .mine, .agent, .app: break
        }
        guard id.domain != .system else { throw .needsRoot(id) }
        let target = id.target
        switch (operation, job.loaded) {
        case (.load, .loaded): return .nothingToDo
        case (.load, .notLoaded):
            guard let path = job.definition?.path else { throw .noPlist(id) }
            guard job.disablement.isDisabled != true else { throw .disabled(id) }
            return .run(["bootstrap", id.domain.target, path])
        case (.unload, .loaded): return .run(["bootout", target])
        case (.unload, .notLoaded): return .nothingToDo
        case (.enable, _):
            guard job.override != .unknown else { throw .stateUnknown(id) }
            return job.disablement.isDisabled == false ? .nothingToDo : .run(["enable", target])
        case (.disable, _):
            guard job.override != .unknown else { throw .stateUnknown(id) }
            return job.override == .disabled ? .nothingToDo : .run(["disable", target])
        case (.start, .loaded(let pid, _)): return pid == nil ? .run(["kickstart", target]) : .nothingToDo
        case (.restart, .loaded): return .run(["kickstart", "-k", target])
        case (.start, .notLoaded), (.restart, .notLoaded): throw .notLoaded(id, operation)
        case (.stop, .loaded(let pid, _)): return pid == nil ? .nothingToDo : .run(["kill", "SIGTERM", target])
        case (.stop, .notLoaded): return .nothingToDo
        case (_, .unknown): throw .stateUnknown(id)
        }
    }

    /// Plans, runs and reads back `operation` on the job with `label`.
    public func perform(_ operation: Operation, label: LaunchLabel, domain: LaunchDomain.Kind? = nil) async throws
        -> Change
    {
        let before = try Self.find(label, domain: domain, in: await read())
        guard case .run(let arguments) = try Self.plan(operation, for: before) else {
            return Change(operation: operation, id: before.id, changed: false, job: before)
        }
        try await launchctl(arguments)
        let (after, confirmed) = await readBack(operation, before: before)
        let remedy = Self.remedy(operation, for: after)
        let notes = [
            confirmed ? nil : "launchd didn't show the change within \(settle.formatted()); this is its state now",
            remedy?.note,
        ].compactMap(\.self)
        return Change(
            operation: operation, id: before.id, changed: true, confirmed: confirmed, job: after,
            note: notes.isEmpty ? nil : notes.joined(separator: "; "), remedy: remedy?.operation)
    }

    /// The job once launchd shows the change, or as it is when `settle`
    /// runs out, with whether it showed it: a stopped process can take a
    /// moment to exit, and a job that runs briefly may come and go before a
    /// read sees it. A launchctl that succeeded is not taken as proof.
    private func readBack(_ operation: Operation, before: LaunchJob) async -> (job: LaunchJob?, confirmed: Bool) {
        let deadline = ContinuousClock.now + settle
        while true {
            let after: LaunchJob?
            if let readOne {
                after = await readOne(before)
            } else {
                after = await read().jobs.first { $0.id == before.id }
            }
            if Self.shows(operation, before: before, after: after) { return (after, true) }
            if Task.isCancelled || ContinuousClock.now >= deadline { return (after, false) }
            try? await Task.sleep(for: .milliseconds(150))
        }
    }

    static func shows(_ operation: Operation, before: LaunchJob, after: LaunchJob?) -> Bool {
        switch operation {
        case .load: after?.loaded.isLoaded == true
        case .unload: after.map { !$0.loaded.isLoaded } ?? true
        case .enable: after?.disablement.isDisabled == false
        case .disable: after?.disablement.isDisabled == true
        // A new process, or a new last exit from one that already ended.
        case .start, .restart, .stop: after.map { $0.loaded != before.loaded } ?? true
        }
    }

    /// When `operation` won't do what a person means by it on `job`, the
    /// operation that would, and why: launchd runs a stopped KeepAlive job
    /// again, so keeping it stopped is unloading it. The app asks this
    /// before a stop, to offer Unload in its confirmation, and every change
    /// reports it after.
    public static func remedy(_ operation: Operation, for job: LaunchJob?) -> (operation: Operation, note: String)? {
        guard operation == .stop, let keepAlive = job?.definition?.starts.keepAlive, keepAlive != .never else {
            return nil
        }
        return (.unload, "it is KeepAlive, so launchd runs it again; unload it to keep it stopped")
    }
}
