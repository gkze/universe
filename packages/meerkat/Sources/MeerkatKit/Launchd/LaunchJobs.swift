import Darwin
import Foundation
import ServiceManagement

/// Lists every launchd job Meerkat can see: the plists in the five launchd
/// folders, and what `launchctl print` reports of the user's `gui` and `user`
/// domains and of `system` (docs/design/launchd.md, "Model"). Read-only,
/// unprivileged: every source here is readable without root.
public enum LaunchJobs {
    /// The largest plist read; a larger file is a problem, not a job.
    public static let plistLimit = 1 << 20

    // Swift 6.4.3 optimized builds returned gui/0 for all three domains
    // when a task returned this pair as a tuple, overwriting earlier reports.
    private struct DomainRead: Sendable {
        let domain: LaunchDomain
        let result: Result<Launchctl.DomainReport, any Error>
    }

    /// The listing now. `read` never throws: what it cannot read becomes an
    /// unknown state and a line in `problems`. `own` names Meerkat's own jobs
    /// (`DaemonService.ownJobs`), which list as `Origin.meerkat`.
    public static func read(
        uid: uid_t = getuid(), home: URL = FileManager.default.homeDirectoryForCurrentUser, own: OwnJobs
    ) async -> LaunchJobList {
        let domains = LaunchDomain.all(uid: uid)
        let reports = await withTaskGroup(of: DomainRead.self) { group in
            for domain in domains {
                group.addTask {
                    do {
                        return DomainRead(domain: domain, result: .success(try await Launchctl.domain(domain)))
                    } catch {
                        return DomainRead(domain: domain, result: .failure(error))
                    }
                }
            }
            return await group.reduce(into: [:]) { $0[$1.domain] = $1.result }
        }
        var problems: [String] = []
        var found: [Found] = []
        for folder in Folder.all(home: home) {
            for path in folder.plists(problems: &problems) {
                switch read(path).flatMap({
                    parse($0, at: path, daemon: folder.daemons, origin: folder.origin, uid: uid)
                }) {
                case .success(let jobs): found += jobs
                case .failure(let problem): problems.append(problem.description)
                }
            }
        }
        var list = assemble(found, reports: reports, own: own, loginItem: loginItem)
        list.problems = problems + list.problems
        return list
    }

    // MARK: - The folders

    /// A launchd folder: whether its plists are daemons (the `system`
    /// domain) or agents (the user's), and whose they are.
    struct Folder {
        let url: URL
        let daemons: Bool
        let origin: LaunchJob.Origin

        /// In the order a label defined twice is taken from: the user's
        /// first, as the one the user can change.
        static func all(home: URL) -> [Folder] {
            [
                Folder(url: home.appending(path: "Library/LaunchAgents"), daemons: false, origin: .mine),
                Folder(url: URL(filePath: "/Library/LaunchAgents"), daemons: false, origin: .agent),
                Folder(url: URL(filePath: "/System/Library/LaunchAgents"), daemons: false, origin: .macOS),
                Folder(url: URL(filePath: "/Library/LaunchDaemons"), daemons: true, origin: .daemon),
                Folder(url: URL(filePath: "/System/Library/LaunchDaemons"), daemons: true, origin: .macOS),
            ]
        }

        /// The folder's `.plist` files, sorted; none when it does not exist.
        func plists(problems: inout [String]) -> [String] {
            do {
                return try FileManager.default.contentsOfDirectory(atPath: url.path)
                    .filter { $0.hasSuffix(".plist") }.sorted().map { url.appending(path: $0).path }
            } catch CocoaError.fileReadNoSuchFile {
                return []
            } catch {
                problems.append("could not list \(url.path): \(error.localizedDescription)")
                return []
            }
        }
    }

    // MARK: - One plist

    /// Why a plist is not a job.
    struct Problem: Error, Equatable, CustomStringConvertible {
        let path: String
        let reason: String
        var description: String { "\(path): \(reason)" }
    }

    /// A job one plist defines in one domain.
    struct Found: Equatable {
        let id: LaunchJobID
        let origin: LaunchJob.Origin
        let definition: LaunchDefinition
    }

    /// The file's bytes, bounded. Opened non-blocking and verified via `fstat`
    /// so a FIFO swapped in at the path can never block the listing (while
    /// still following symlinks, as nix-darwin and Homebrew link their agents).
    static func read(_ path: String) -> Result<Data, Problem> {
        let fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else {
            return .failure(Problem(path: path, reason: "could not be opened"))
        }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & S_IFMT == S_IFREG else {
            return .failure(Problem(path: path, reason: "is not a regular file"))
        }
        var data = Data()
        data.reserveCapacity(min(Int(max(0, info.st_size)), plistLimit))
        var buffer = [UInt8](repeating: 0, count: 16_384)
        while data.count <= plistLimit {
            let remaining = (plistLimit + 1) - data.count
            let count = buffer.withUnsafeMutableBytes { raw in
                Darwin.read(fd, raw.baseAddress, min(raw.count, remaining))
            }
            if count > 0 {
                data.append(contentsOf: buffer.prefix(count))
            } else if count == 0 {
                break
            } else if errno == EINTR {
                continue
            } else {
                let reason = String(cString: strerror(errno))
                return .failure(Problem(path: path, reason: "could not be read: \(reason)"))
            }
        }
        guard data.count <= plistLimit else {
            return .failure(Problem(path: path, reason: "larger than \(plistLimit) bytes"))
        }
        return .success(data)
    }

    /// Re-reads one job's live state from only its own launchd domain, avoiding
    /// rescanning all five plist folders and every domain during control
    /// read-back. Returns `nil` when a plist-less job is no longer loaded.
    public static func refresh(_ job: LaunchJob) async -> LaunchJob? {
        let report = try? await Launchctl.domain(job.id.domain)
        let loaded = report?.services.map { $0[job.id.label] ?? .notLoaded } ?? .unknown
        let override: LaunchJob.Override =
            switch report?.overrides.map({ $0[job.id.label] }) {
            case nil: .unknown
            case .some(nil): .notSet
            case .some(true): .disabled
            case .some(false): .enabled
            }
        if job.definition == nil, loaded == .notLoaded { return nil }
        return LaunchJob(
            id: job.id, origin: job.origin, definition: job.definition, loaded: loaded, override: override,
            loginItem: job.definition.map { loginItem($0.path) } ?? .notApplicable)
    }

    /// A job's plist as text, read again now: an XML file as written, with
    /// its comments and layout; a binary one decoded and shown as XML, which
    /// is a rendering of it, not its bytes.
    public static func text(of definition: LaunchDefinition) -> Result<String, any Error> {
        read(definition.path).mapError { $0 as any Error }.flatMap { data in
            guard data.starts(with: Data("bplist".utf8)) else { return .success(String(decoding: data, as: UTF8.self)) }
            return Result {
                let plist = try PropertyListSerialization.propertyList(from: data, format: nil)
                let xml = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
                return String(decoding: xml, as: UTF8.self)
            }
        }
    }

    /// The jobs a plist defines: one, or two for an agent whose session
    /// types name both Aqua and Background, or none for one that loads only
    /// in a session Meerkat does not read (LoginWindow). Values from the file
    /// are untrusted: each key is read only as the type launchd takes.
    static func parse(
        _ data: Data, at path: String, daemon: Bool, origin: LaunchJob.Origin, uid: uid_t
    ) -> Result<[Found], Problem> {
        let plist: Any
        do {
            plist = try PropertyListSerialization.propertyList(from: data, format: nil)
        } catch {
            return .failure(Problem(path: path, reason: "is not a property list"))
        }
        guard let keys = plist as? [String: Any] else {
            return .failure(Problem(path: path, reason: "is not a dictionary"))
        }
        guard let text = keys["Label"] as? String else {
            return .failure(Problem(path: path, reason: "has no Label"))
        }
        guard let label = LaunchLabel(text) else {
            return .failure(Problem(path: path, reason: "has a Label Meerkat does not handle: \(text.prefix(100))"))
        }
        let programArguments = keys["ProgramArguments"] as? [String]
        let keepAlive: LaunchDefinition.KeepAlive =
            switch keys["KeepAlive"] {
            case let value as Bool: value ? .always : .never
            case is [String: Any]: .conditional
            default: .never
            }
        // A key launchd would not take in this shape counts as absent, as
        // launchd ignores it; `as? Int` refuses what does not fit, never traps.
        let interval = (keys["StartInterval"] as? Int).flatMap { $0 > 0 ? $0 : nil }
        let starts = LaunchDefinition.Starts(
            runAtLoad: keys["RunAtLoad"] as? Bool ?? false, keepAlive: keepAlive, interval: interval,
            onCalendar: keys["StartCalendarInterval"] is [String: Any] || keys["StartCalendarInterval"] is [Any],
            onFileChange: !((keys["WatchPaths"] as? [Any]) ?? []).isEmpty
                || !((keys["QueueDirectories"] as? [Any]) ?? []).isEmpty,
            onDemand: !((keys["Sockets"] as? [String: Any]) ?? [:]).isEmpty
                || !((keys["MachServices"] as? [String: Any]) ?? [:]).isEmpty)
        let definition = LaunchDefinition(
            path: path, format: data.starts(with: Data("bplist".utf8)) ? .binary : .xml,
            program: keys["Program"] as? String ?? programArguments?.first,
            arguments: programArguments.map { Array($0.dropFirst()) }, starts: starts,
            standardOut: keys["StandardOutPath"] as? String, standardError: keys["StandardErrorPath"] as? String,
            disabled: keys["Disabled"] as? Bool ?? false,
            nameMismatch: URL(filePath: path).deletingPathExtension().lastPathComponent != label.rawValue)
        let domains = daemon ? [.system] : agentDomains(keys["LimitLoadToSessionType"], uid: uid)
        guard !domains.isEmpty else {
            return .failure(Problem(path: path, reason: "loads only in a session Meerkat does not read"))
        }
        return .success(
            domains.map { Found(id: LaunchJobID(domain: $0, label: label), origin: origin, definition: definition) })
    }

    /// The domains an agent loads into: `gui` for Aqua, the default, and
    /// `user` for Background.
    static func agentDomains(_ sessionTypes: Any?, uid: uid_t) -> [LaunchDomain] {
        let types: Set<String> =
            switch sessionTypes {
            case nil: ["Aqua"]
            case let type as String: [type]
            case let types as [String]: Set(types)
            default: []
            }
        return (types.contains("Aqua") ? [.gui(uid)] : []) + (types.contains("Background") ? [.user(uid)] : [])
    }

    // MARK: - Assembling

    /// The listing from the plists found and each domain's report. Pure but
    /// for `loginItem`, so tests give it recorded reports.
    static func assemble(
        _ found: [Found], reports: [LaunchDomain: Result<Launchctl.DomainReport, any Error>],
        own: OwnJobs, loginItem: (String) -> LaunchJob.LoginItem
    ) -> LaunchJobList {
        var problems: [String] = []
        var definitions: [LaunchJobID: Found] = [:]
        // Jobs a macOS folder defines too, whichever definition is listed:
        // a plist of the user's must not make Apple's job look like theirs.
        var definedByMacOS: Set<LaunchJobID> = []
        for entry in found {
            if entry.origin == .macOS { definedByMacOS.insert(entry.id) }
            if let first = definitions[entry.id] {
                problems.append(
                    "\(entry.id) is defined twice, by \(first.definition.path) and \(entry.definition.path); "
                        + "listing the first")
            } else {
                definitions[entry.id] = entry
            }
        }
        var jobs: [LaunchJob] = []
        for domain in Set(reports.keys).union(definitions.keys.map(\.domain)).sorted() {
            var services: [LaunchLabel: LaunchJob.Loaded]?
            var overrides: [LaunchLabel: Bool]?
            switch reports[domain] {
            case .success(let report)?:
                services = report.services
                overrides = report.overrides
                if services == nil {
                    problems.append("launchctl print \(domain.target) had no services block; loaded state unknown")
                }
                if overrides == nil {
                    problems.append(
                        "launchctl print \(domain.target) had no disabled services block; overrides unknown")
                }
                if report.skippedRows > 0 {
                    problems.append("\(report.skippedRows) rows of launchctl print \(domain.target) were skipped")
                }
            case .failure(let error)?:
                problems.append("\(error); \(domain.target)'s state unknown")
            case nil:
                problems.append("\(domain.target) was not read; its state unknown")
            }
            let defined = definitions.keys.filter { $0.domain == domain }.map(\.label)
            for label in Set(defined).union(services.map { Array($0.keys) } ?? []) {
                let id = LaunchJobID(domain: domain, label: label)
                let entry = definitions[id]
                let definition = entry?.definition
                let override: LaunchJob.Override =
                    switch overrides.map({ $0[label] }) {
                    case nil: .unknown
                    case .some(nil): .notSet
                    case .some(true): .disabled
                    case .some(false): .enabled
                    }
                jobs.append(
                    LaunchJob(
                        id: id,
                        origin: definedByMacOS.contains(id)
                            ? (own.contains(label) ? .meerkat : .macOS) : origin(of: label, from: entry, own: own),
                        definition: definition,
                        loaded: services.map { $0[label] ?? .notLoaded } ?? .unknown, override: override,
                        loginItem: definition.map { loginItem($0.path) } ?? .notApplicable))
            }
        }
        return LaunchJobList(jobs: jobs.sorted { $0.id < $1.id }, problems: problems)
    }

    /// Labels Apple's own jobs use when they have no plist in the launchd
    /// folders: its daemons' XPC services and the apps it ships.
    static let applePrefixes = ["com.apple.", "application.com.apple."]

    /// Meerkat's own by label, whatever folder holds it; else Apple's by
    /// label, whatever folder holds it, so a plist in a folder the user (or
    /// a rule granted it) can write cannot make one of Apple's jobs
    /// changeable; else the folder's; else, for a job loaded without a
    /// plist, an app's.
    static func origin(of label: LaunchLabel, from entry: Found?, own: OwnJobs) -> LaunchJob.Origin {
        if own.contains(label) { return .meerkat }
        if applePrefixes.contains(where: { label.rawValue.hasPrefix($0) }) { return .macOS }
        return entry?.origin ?? .app
    }

    /// Whether the user allowed the plist in Login Items. Background Task
    /// Management tracks plists outside `/System` only.
    static func loginItem(_ path: String) -> LaunchJob.LoginItem {
        guard !path.hasPrefix("/System/") else { return .notApplicable }
        return switch SMAppService.statusForLegacyPlist(at: URL(filePath: path)) {
        case .enabled: .allowed
        case .requiresApproval: .requiresApproval
        case .notRegistered: .notRegistered
        case .notFound: .notListed
        @unknown default: .notListed
        }
    }
}
