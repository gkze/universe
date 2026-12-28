import Darwin
import Foundation

/// A launchd domain Meerkat reads (docs/design/launchd.md, "Model"). The
/// user's agents load into `gui` when their session type is Aqua, which is
/// the default, and into `user` when it is Background; daemons into `system`.
public enum LaunchDomain: Hashable, Sendable, Comparable {
    case gui(uid_t)
    case user(uid_t)
    case system

    /// The domains of the user `uid`, in the order a listing shows them.
    public static func all(uid: uid_t) -> [LaunchDomain] { Kind.allCases.map { LaunchDomain(kind: $0, uid: uid) } }

    /// A domain without its user: what a filter or `--domain` names.
    public enum Kind: String, Sendable, CaseIterable, Codable {
        case gui, user, system
    }

    /// The domain as launchctl names it: `gui/501`, `user/501`, `system`.
    public var target: String {
        switch self {
        case .gui(let uid): "gui/\(uid)"
        case .user(let uid): "user/\(uid)"
        case .system: "system"
        }
    }

    /// The domain of `kind` for the user `uid`.
    public init(kind: Kind, uid: uid_t) {
        switch kind {
        case .gui: self = .gui(uid)
        case .user: self = .user(uid)
        case .system: self = .system
        }
    }

    public var kind: Kind {
        switch self {
        case .gui: .gui
        case .user: .user
        case .system: .system
        }
    }
}

extension LaunchDomain: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        let parts = text.split(separator: "/", omittingEmptySubsequences: false)
        switch (parts.count, parts.first) {
        case (1, "system"): self = .system
        case (2, "gui"), (2, "user"):
            guard let uid = uid_t(parts[1]), let kind = Kind(rawValue: String(parts[0])) else {
                throw DecodingError.dataCorruptedError(in: container, debugDescription: "no domain \(text)")
            }
            self = LaunchDomain(kind: kind, uid: uid)
        default:
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "no domain \(text)")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(target)
    }
}

/// Meerkat's own launchd jobs, which list as `Origin.meerkat` and which no
/// job surface changes (docs/design/launchd.md, "Harm model"): the labels
/// the bundle registers, and the label prefixes of jobs launchd makes for
/// it, such as LaunchServices' `application.<bundle id>.<n>.<n>` for the
/// running app.
public struct OwnJobs: Sendable, Equatable, ExpressibleByArrayLiteral {
    public let labels: Set<LaunchLabel>
    public let prefixes: [String]

    public init(labels: Set<LaunchLabel>, prefixes: [String] = []) {
        self.labels = labels
        self.prefixes = prefixes
    }

    public init(arrayLiteral labels: LaunchLabel...) { self.init(labels: Set(labels)) }

    public func contains(_ label: LaunchLabel) -> Bool {
        labels.contains(label) || prefixes.contains { label.rawValue.hasPrefix($0) }
    }
}

/// A job's label, validated where it enters: a plist's `Label`, a row of
/// launchctl's output, a command-line argument. Only the characters every
/// label on a Mac of today uses (measured: 1,060 of them, all within
/// `A–Z a–z 0–9 . _ -`, the longest 100 bytes), plus `+`, and never a
/// leading `-`, so a label reaches launchctl neither as an option nor as a
/// path (`gui/501/<label>` splits on `/`).
public struct LaunchLabel: Hashable, Sendable, Comparable, CustomStringConvertible {
    public let rawValue: String

    public static let maxBytes = 255

    public init?(_ text: String) {
        guard !text.isEmpty, text.utf8.count <= Self.maxBytes, !text.hasPrefix("-"), text != ".", text != "..",
            text.unicodeScalars.allSatisfy(Self.allowed.contains)
        else { return nil }
        rawValue = text
    }

    private static let allowed = CharacterSet(
        charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-+")

    public var description: String { rawValue }

    public static func < (lhs: LaunchLabel, rhs: LaunchLabel) -> Bool { lhs.rawValue < rhs.rawValue }
}

extension LaunchLabel: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let text = try container.decode(String.self)
        guard let label = LaunchLabel(text) else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "not a launchd label: \(text)")
        }
        self = label
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(rawValue)
    }
}

/// A job's identity: its domain and label, not its file. launchd goes by
/// `Label`, and one plist can define a job in two domains.
public struct LaunchJobID: Hashable, Sendable, Comparable, Codable, CustomStringConvertible {
    public let domain: LaunchDomain
    public let label: LaunchLabel

    public init(domain: LaunchDomain, label: LaunchLabel) {
        self.domain = domain
        self.label = label
    }

    /// The job as launchctl names it: `gui/501/com.example.job`.
    public var target: String { "\(domain.target)/\(label.rawValue)" }

    public var description: String { target }

    public static func < (lhs: LaunchJobID, rhs: LaunchJobID) -> Bool {
        (lhs.domain, lhs.label) < (rhs.domain, rhs.label)
    }
}

/// One job and its state, as independent axes: each changes on its own and
/// has its own command (docs/design/launchd.md, "Model"). Whether the loaded
/// definition is the file on disk now ("applied") comes with the operations
/// that change it.
public struct LaunchJob: Sendable, Equatable, Codable, Identifiable {
    public let id: LaunchJobID
    /// Who it belongs to, as a person reads it: the Kind column.
    public var origin: Origin
    /// The plist that defines it, or nil for a job loaded without one in
    /// the launchd folders: submitted by an app (`SMAppService`, as meerkatd
    /// is) or an XPC service.
    public var definition: LaunchDefinition?
    public var loaded: Loaded
    public var override: Override
    public var loginItem: LoginItem

    public init(
        id: LaunchJobID, origin: Origin, definition: LaunchDefinition?, loaded: Loaded, override: Override,
        loginItem: LoginItem
    ) {
        self.id = id
        self.origin = origin
        self.definition = definition
        self.loaded = loaded
        self.override = override
        self.loginItem = loginItem
    }

    /// Whether launchd holds the job in its domain, and if so its process.
    public enum Loaded: Sendable, Equatable {
        case loaded(pid: pid_t?, lastExit: LastExit?)
        case notLoaded
        /// launchctl's report of the domain could not be read or parsed.
        case unknown

        public var pid: pid_t? {
            if case .loaded(let pid, _) = self { pid } else { nil }
        }

        public var isLoaded: Bool {
            if case .loaded = self { true } else { false }
        }
    }

    /// Who a job belongs to, from where its plist lives, or for a job with
    /// none, from its label. Everything but `macOS` is third party: what the
    /// user or the software they installed added to the Mac.
    public enum Origin: String, Sendable, Equatable, Codable, CaseIterable {
        /// `~/Library/LaunchAgents`: the user's own agents.
        case mine
        /// `/Library/LaunchAgents`: installed for every user.
        case agent
        /// `/Library/LaunchDaemons`.
        case daemon
        /// Loaded without a plist in the launchd folders, by an app
        /// (`SMAppService`, an app's XPC services, the app itself).
        case app
        /// `/System/Library`, or loaded without a plist under Apple's label
        /// prefixes.
        case macOS
        /// Meerkat's own jobs, which this surface lists but never changes.
        case meerkat

        public var isThirdParty: Bool { self != .macOS }

        /// The Kind column's word, for every surface.
        public var title: String {
            switch self {
            case .mine: "My agent"
            case .agent: "Agent"
            case .daemon: "Daemon"
            case .app: "App"
            case .macOS: "macOS"
            case .meerkat: "Meerkat"
            }
        }
    }

    /// How the job's last process ended, as launchd recorded it. When the
    /// kernel's memory manager ended it, `print` shows a reason in
    /// parentheses in place of a status (docs/design/launchd.md, "Evidence").
    public enum LastExit: Sendable, Equatable, Codable {
        case status(Int32)
        case signal(Int32)
        /// `(jt)`: jetsam killed it to free memory (`OS_REASON_JETSAM`).
        case jetsam
        /// `(pe)`: it exited while idle because memory was wanted
        /// (`JETSAM_REASON_MEMORY_IDLE_EXIT`), as launchd asks of jobs
        /// that opt in.
        case idleExit
        /// Another parenthesized reason, as launchd shows it without the
        /// parentheses: kept, so the job keeps its state, rather than
        /// dropping the row.
        case reason(String)

        /// A nonzero status, or a signal other than SIGTERM, which is how
        /// launchd itself stops a job. The memory manager ending a job is
        /// the system's doing, not the job failing, and an unknown reason
        /// is not claimed as one.
        public var isFailure: Bool {
            switch self {
            case .status(let code): code != 0
            case .signal(let number): number != SIGTERM
            case .jetsam, .idleExit, .reason: false
            }
        }
    }

    /// launchd's persistent override from `launchctl enable` or `disable`,
    /// which wins over the plist's own `Disabled` key. `notSet`, not `none`,
    /// so a comparison with an optional's `.none` cannot pick it by mistake.
    public enum Override: String, Sendable, Equatable, Codable {
        case enabled, disabled, notSet, unknown
    }

    /// Whether the user allowed the plist in Login Items (Background Task
    /// Management), for plists outside `/System`.
    public enum LoginItem: String, Sendable, Equatable, Codable {
        case allowed, requiresApproval, notRegistered, notListed, notApplicable
    }

    /// Whether launchd would refuse to load it, and what decides that: the
    /// override, else the plist's `Disabled` key. The one place that rule
    /// lives; every surface words this.
    public enum Disablement: Sendable, Equatable {
        case enabled
        /// `launchctl enable`, which also overrides a plist that says
        /// `Disabled` (`plistSaysDisabled`).
        case enabledByOverride(plistSaysDisabled: Bool)
        case disabledByOverride
        case disabledByPlist
        /// The override could not be read.
        case unknown

        /// nil when unknown.
        public var isDisabled: Bool? {
            switch self {
            case .enabled, .enabledByOverride: false
            case .disabledByOverride, .disabledByPlist: true
            case .unknown: nil
            }
        }
    }

    public var disablement: Disablement {
        let plistSaysDisabled = definition?.disabled ?? false
        return switch override {
        case .disabled: .disabledByOverride
        case .enabled: .enabledByOverride(plistSaysDisabled: plistSaysDisabled)
        case .notSet: plistSaysDisabled ? .disabledByPlist : .enabled
        case .unknown: .unknown
        }
    }
}

extension LaunchJob.Loaded: Codable {
    private enum CodingKeys: String, CodingKey { case state, pid, lastExit }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .state) {
        case "loaded":
            self = .loaded(
                pid: try container.decodeIfPresent(pid_t.self, forKey: .pid),
                lastExit: try container.decodeIfPresent(LaunchJob.LastExit.self, forKey: .lastExit))
        case "notLoaded": self = .notLoaded
        case "unknown": self = .unknown
        case let other:
            throw DecodingError.dataCorruptedError(
                forKey: .state, in: container, debugDescription: "no loaded state \(other)")
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case .loaded(let pid, let lastExit):
            try container.encode("loaded", forKey: .state)
            try container.encodeIfPresent(pid, forKey: .pid)
            try container.encodeIfPresent(lastExit, forKey: .lastExit)
        case .notLoaded: try container.encode("notLoaded", forKey: .state)
        case .unknown: try container.encode("unknown", forKey: .state)
        }
    }
}

/// What a job's plist says, read at the interop seam into the few keys a
/// listing shows. The file is the authority; this is a projection of it.
public struct LaunchDefinition: Sendable, Equatable, Codable {
    public let path: String
    public let format: Format
    /// What launchd runs: `Program`, else `ProgramArguments`' first.
    public let program: String?
    /// `ProgramArguments` after the program. They can hold secrets, so they
    /// never leave the user's own surfaces (`withoutArguments`).
    public private(set) var arguments: [String]?
    public let starts: Starts
    /// `StandardOutPath` and `StandardErrorPath`.
    public let standardOut: String?
    public let standardError: String?
    /// The plist's own `Disabled` key.
    public let disabled: Bool
    /// The file name without `.plist` differs from `Label`: launchd goes by
    /// `Label`, so this is a warning, not an error.
    public let nameMismatch: Bool

    public enum Format: String, Sendable, Equatable, Codable { case xml, binary }

    public enum KeepAlive: String, Sendable, Equatable, Codable {
        case never, always
        /// A dictionary of conditions.
        case conditional
    }

    /// What makes launchd start the job, from the keys that do.
    public struct Starts: Sendable, Equatable, Codable {
        public var runAtLoad = false
        public var keepAlive = KeepAlive.never
        /// `StartInterval`, in seconds, when positive.
        public var interval: Int?
        /// `StartCalendarInterval`.
        public var onCalendar = false
        /// `WatchPaths` or `QueueDirectories`.
        public var onFileChange = false
        /// `Sockets` or `MachServices`: launchd starts it when a client
        /// connects.
        public var onDemand = false

        public init(
            runAtLoad: Bool = false, keepAlive: KeepAlive = .never, interval: Int? = nil, onCalendar: Bool = false,
            onFileChange: Bool = false, onDemand: Bool = false
        ) {
            self.runAtLoad = runAtLoad
            self.keepAlive = keepAlive
            self.interval = interval
            self.onCalendar = onCalendar
            self.onFileChange = onFileChange
            self.onDemand = onDemand
        }

        /// One line a person reads: "At load, kept alive", "Every 1 h",
        /// "On demand". The one wording of the triggers, for every surface.
        public var summary: String {
            var parts: [String] = []
            if runAtLoad { parts.append("at load") }
            if let interval { parts.append("every \(Self.duration(interval))") }
            if onCalendar { parts.append("on a schedule") }
            if onFileChange { parts.append("when files change") }
            if onDemand { parts.append("on demand") }
            switch keepAlive {
            case .always: parts.append("kept alive")
            case .conditional: parts.append("kept alive on conditions")
            case .never: break
            }
            guard let first = parts.first else { return "Only when started" }
            return ([first.prefix(1).uppercased() + first.dropFirst()] + parts.dropFirst()).joined(separator: ", ")
        }

        private enum CodingKeys: String, CodingKey {
            case runAtLoad, keepAlive, interval, onCalendar, onFileChange, onDemand, summary
        }

        public init(from decoder: any Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            runAtLoad = try container.decode(Bool.self, forKey: .runAtLoad)
            keepAlive = try container.decode(KeepAlive.self, forKey: .keepAlive)
            interval = try container.decodeIfPresent(Int.self, forKey: .interval)
            onCalendar = try container.decode(Bool.self, forKey: .onCalendar)
            onFileChange = try container.decode(Bool.self, forKey: .onFileChange)
            onDemand = try container.decode(Bool.self, forKey: .onDemand)
        }

        /// Every trigger, and `summary` beside them, so JSON readers (the
        /// CLI's, MCP clients) get the line the app shows.
        public func encode(to encoder: any Encoder) throws {
            var container = encoder.container(keyedBy: CodingKeys.self)
            try container.encode(runAtLoad, forKey: .runAtLoad)
            try container.encode(keepAlive, forKey: .keepAlive)
            try container.encodeIfPresent(interval, forKey: .interval)
            try container.encode(onCalendar, forKey: .onCalendar)
            try container.encode(onFileChange, forKey: .onFileChange)
            try container.encode(onDemand, forKey: .onDemand)
            try container.encode(summary, forKey: .summary)
        }

        private static func duration(_ seconds: Int) -> String {
            if seconds % 3600 == 0 { return "\(seconds / 3600) h" }
            if seconds % 60 == 0 { return "\(seconds / 60) min" }
            return "\(seconds) s"
        }
    }

    public init(
        path: String, format: Format, program: String?, arguments: [String]?, starts: Starts,
        standardOut: String? = nil, standardError: String? = nil, disabled: Bool, nameMismatch: Bool
    ) {
        self.path = path
        self.format = format
        self.program = program
        self.arguments = arguments
        self.starts = starts
        self.standardOut = standardOut
        self.standardError = standardError
        self.disabled = disabled
        self.nameMismatch = nameMismatch
    }

    /// The definition without the arguments after the program, for surfaces
    /// that leave the user (MCP; docs/design/launchd.md, "Harm model").
    public var withoutArguments: LaunchDefinition {
        var definition = self
        definition.arguments = nil
        return definition
    }
}

/// Every job Meerkat can see, and what it could not read. A listing never
/// fails as a whole: a domain launchctl would not report leaves its jobs'
/// state unknown, and a plist that does not parse is a problem beside the
/// jobs, not a failed listing.
extension LaunchJob {
    /// The job without arguments after its program, for MCP.
    public var withoutArguments: LaunchJob {
        var job = self
        job.definition = definition?.withoutArguments
        return job
    }
}

public struct LaunchJobList: Sendable, Equatable, Codable {
    public var jobs: [LaunchJob]
    public var problems: [String]

    public init(jobs: [LaunchJob], problems: [String]) {
        self.jobs = jobs
        self.problems = problems
    }

    /// The jobs whose label is `label`, in every domain.
    public func jobs(labelled label: LaunchLabel) -> [LaunchJob] { jobs.filter { $0.id.label == label } }

    /// The list without arguments after each program, for MCP.
    public var withoutArguments: LaunchJobList {
        var list = self
        list.jobs = jobs.map(\.withoutArguments)
        return list
    }
}
