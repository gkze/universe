import ArgumentParser
import Darwin
import Foundation
import MeerkatIPC
import MeerkatKit

// MARK: - jobs

/// launchd's jobs, read without the daemon: the CLI is the user, as the
/// daemon is, so the daemon adds a hop and no boundary
/// (docs/design/launchd.md, "Surfaces").
struct Jobs: AsyncParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "List launchd's jobs: the user's agents, and the system's agents and daemons.",
        discussion: """
            Reads the plists in ~/Library/LaunchAgents, /Library/LaunchAgents, /Library/LaunchDaemons and \
            their /System counterparts, and what launchctl reports of the gui, user and system domains. \
            Nothing here needs root. What could not be read is a note on stderr (in `problems` with \
            --json), not a failure. load, unload, enable, disable, start, restart and stop change the \
            user's own jobs, in the gui and user domains, as the app's Launch Jobs page does; macOS's \
            jobs, the system domain and Meerkat's own are refused.
            """,
        subcommands: [
            List.self, Show.self, Load.self, Unload.self, Enable.self, Disable.self, Start.self, Restart.self,
            Stop.self,
        ],
        defaultSubcommand: List.self
    )

    /// `--domain`: the kinds MeerkatKit names, by their raw values, so the
    /// CLI keeps no list of its own.
    static let domainHelp = ArgumentHelp(
        "Only this domain: \(LaunchDomain.Kind.allCases.map(\.rawValue).joined(separator: ", ")).")

    static func scope(_ text: String) throws -> LaunchJobQuery.Scope {
        guard let scope = LaunchJobQuery.Scope(rawValue: text) else {
            throw ValidationError(
                "no scope \(text): use \(LaunchJobQuery.Scope.allCases.map(\.rawValue).joined(separator: ", "))")
        }
        return scope
    }

    static func sortKey(_ text: String) throws -> LaunchJobQuery.SortKey {
        guard let key = LaunchJobQuery.SortKey(rawValue: text) else {
            throw ValidationError(
                "no sort key \(text): use \(LaunchJobQuery.SortKey.allCases.map(\.rawValue).joined(separator: ", "))")
        }
        return key
    }

    static func domainKind(_ text: String) throws -> LaunchDomain.Kind {
        guard let kind = LaunchDomain.Kind(rawValue: text) else {
            throw ValidationError(
                "no domain \(text): use \(LaunchDomain.Kind.allCases.map(\.rawValue).joined(separator: ", "))")
        }
        return kind
    }

    struct List: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Every job, its state and its plist.",
            discussion: """
                Filters, searches, sorts and counts as the app's Launch Jobs page and meerkat://jobs do. \
                KIND is who it belongs to: My agent (~/Library/LaunchAgents), Agent (/Library/LaunchAgents), \
                Daemon (/Library/LaunchDaemons), App (loaded by an app, without a plist), macOS or Meerkat. \
                STATE is running, loaded (launchd holds it, no process now), - (not loaded) or ? (unknown). \
                LAST is the last exit status, or sig N for the signal that ended it. OFF is yes when launchd \
                would not load it: its override, else the plist's Disabled key.
                """)

        @Option(
            name: .shortAndLong,
            help: ArgumentHelp(
                "Third party (yours and what installed software added), macOS's own, or all: "
                    + "\(LaunchJobQuery.Scope.allCases.map(\.rawValue).joined(separator: ", ")).",
                valueName: "scope"),
            transform: Jobs.scope)
        var scope: LaunchJobQuery.Scope = .all

        @Option(name: .shortAndLong, help: Jobs.domainHelp, transform: Jobs.domainKind)
        var domain: LaunchDomain.Kind?

        @Flag(name: .shortAndLong, help: "Only jobs launchd holds now.")
        var loaded = false

        @Option(
            name: .shortAndLong,
            help: ArgumentHelp("Only jobs whose label or program contains this, ignoring case.", valueName: "text"))
        var match = ""

        @Option(
            name: [.customShort("k"), .customLong("sort")],
            help: ArgumentHelp(
                "Sort by \(LaunchJobQuery.SortKey.allCases.map(\.rawValue).joined(separator: ", ")).",
                valueName: "key"),
            transform: Jobs.sortKey)
        var sort: LaunchJobQuery.SortKey = .label

        @Flag(name: .shortAndLong, help: "Sort in reverse.")
        var reverse = false

        @Flag(name: .shortAndLong, help: "Print JSON: the query, its counts, the jobs and the problems.")
        var json = false

        var query: LaunchJobQuery {
            LaunchJobQuery(
                scope: scope, domain: domain, loadedOnly: loaded, search: match, sort: sort, ascending: !reverse)
        }

        func run() async throws {
            let listing = LaunchJobListing(await LaunchJobs.read(own: DaemonService.ownJobs), query: query)
            if json { return try printJSON(listing, pretty: true) }
            print(
                "\(padField("DOMAIN", 8)) \(padField("KIND", 9)) \(padField("STATE", 8)) "
                    + "\(padField("PID", 7, right: true)) \(padField("LAST", 7)) \(padField("OFF", 4)) LABEL")
            for job in listing.jobs {
                print(
                    "\(padField(job.id.domain.kind.rawValue, 8)) \(padField(job.origin.title, 9)) "
                        + "\(padField(job.loaded.word, 8)) "
                        + "\(padField(job.loaded.pid.map(String.init) ?? "", 7, right: true)) "
                        + "\(padField(job.loaded.lastExitWord, 7)) \(padField(job.offWord, 4)) \(job.id.label)")
            }
            let counts = listing.counts
            stderrLine(
                "\(counts.jobs) of \(listing.total) jobs, \(counts.loaded) loaded, \(counts.running) running, "
                    + "\(counts.disabled) disabled, \(counts.failed) exited with an error")
            for problem in listing.problems { stderrLine("note: \(terminalSafe(problem))") }
        }
    }

    struct Show: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "One job's state and its plist's text.",
            discussion: """
                Shows the job in every domain that has it, unless --domain names one. A binary plist is shown \
                as XML, decoded. Exits \(ExitStatus.failure.code) when no job has the label.
                """)

        @Argument(help: "The job's label.")
        var label: String

        @Option(name: .shortAndLong, help: Jobs.domainHelp, transform: Jobs.domainKind)
        var domain: LaunchDomain.Kind?

        @Flag(name: .shortAndLong, help: "Print JSON: each job, and its plist's text.")
        var json = false

        /// One job as `--json` prints it: the plist's text, or why it could
        /// not be read.
        struct Entry: Encodable {
            let job: LaunchJob
            let plist: String?
            let plistError: String?
        }

        func validate() throws {
            guard LaunchLabel(label) != nil else {
                throw ValidationError(
                    "\(label) is not a launchd label: letters, digits and . _ - +, not starting with -")
            }
        }

        func run() async throws {
            // `validate` refused any other.
            guard let label = LaunchLabel(label) else { throw ValidationError("\(self.label) is not a launchd label") }
            let list = await LaunchJobs.read(own: DaemonService.ownJobs)
            let jobs = list.jobs(labelled: label).filter { job in domain.map { job.id.domain.kind == $0 } ?? true }
            guard !jobs.isEmpty else {
                throw CommandFailure("no job \(label)\(domain.map { " in the \($0.rawValue) domain" } ?? "")")
            }
            let entries = jobs.map { job in
                let text = job.definition.map(LaunchJobs.text(of:))
                return Entry(
                    job: job, plist: try? text?.get(),
                    plistError: text.flatMap { if case .failure(let error) = $0 { "\(error)" } else { nil } })
            }
            if json { return try printJSON(entries, pretty: true) }
            for (index, entry) in entries.enumerated() {
                if index > 0 { print("") }
                print(Self.describe(entry))
            }
        }

        /// The job's state, one axis to a line, then its plist.
        static func describe(_ entry: Entry) -> String {
            let job = entry.job
            var lines = [job.id.target]
            lines.append("  \(padField("kind", 12)) \(job.origin.title)")
            func field(_ name: String, _ value: String) {
                lines.append("  \(padField(name, 12)) \(terminalSafe(value))")
            }
            switch job.loaded {
            case .loaded(let pid, let lastExit):
                field("state", pid.map { "running, pid \($0)" } ?? "loaded, not running")
                if lastExit != nil { field("last exit", job.loaded.lastExitWord) }
            case .notLoaded: field("state", "not loaded")
            case .unknown: field("state", "unknown")
            }
            field("disabled", job.offDescription)
            field("login item", job.loginItem.phrase)
            guard let definition = job.definition else {
                field("plist", "none in the launchd folders: submitted by an app, or an XPC service")
                return lines.joined(separator: "\n")
            }
            field("plist", definition.path + (definition.format == .binary ? " (binary)" : ""))
            if definition.nameMismatch { field("warning", "the file's name is not its Label; launchd goes by Label") }
            field("program", definition.program ?? "none")
            if let arguments = definition.arguments, !arguments.isEmpty {
                field("arguments", arguments.joined(separator: " "))
            }
            field("starts", definition.starts.summary)
            if let output = definition.standardOut { field("output", output) }
            if let errors = definition.standardError, errors != definition.standardOut { field("errors", errors) }
            lines.append("")
            if let plist = entry.plist {
                // Tabs are the plist's layout; every other control character
                // is escaped, as in any text another program wrote.
                lines += plist.split(separator: "\n", omittingEmptySubsequences: false).map { line in
                    line.split(separator: "\t", omittingEmptySubsequences: false).map { terminalSafe(String($0)) }
                        .joined(separator: "\t")
                }
            } else if let error = entry.plistError {
                lines.append("(the plist could not be read: \(terminalSafe(error)))")
            }
            return lines.joined(separator: "\n")
        }
    }
}

extension LaunchJob.Loaded {
    /// The listing's STATE column.
    var word: String {
        switch self {
        case .loaded(let pid, _): pid == nil ? "loaded" : "running"
        case .notLoaded: "-"
        case .unknown: "?"
        }
    }

    var lastExitWord: String {
        guard case .loaded(_, let lastExit?) = self else { return "-" }
        switch lastExit {
        case .status(let code): return String(code)
        case .signal(let number): return "sig \(number)"
        case .jetsam: return "jetsam"
        case .idleExit: return "idle"
        case .reason(let reason): return "(\(reason))"
        }
    }
}

extension LaunchJob {
    /// The listing's OFF column.
    var offWord: String {
        switch disablement.isDisabled {
        case true?: "yes"
        case false?: ""
        case nil: "?"
        }
    }

    var offDescription: String {
        switch disablement {
        case .enabled: "no"
        case .enabledByOverride(let plistSaysDisabled):
            "no, by launchctl enable" + (plistSaysDisabled ? " (the plist says Disabled)" : "")
        case .disabledByOverride: "yes, by launchctl disable"
        case .disabledByPlist: "yes, by the plist's Disabled key"
        case .unknown: "unknown"
        }
    }
}

extension LaunchJob.LoginItem {
    var phrase: String {
        switch self {
        case .allowed: "allowed"
        case .requiresApproval: "needs approval in Login Items"
        case .notRegistered: "not registered with Login Items"
        case .notListed: "not listed in Login Items"
        case .notApplicable: "not applicable"
        }
    }
}

// MARK: - Changing a job

extension Jobs {
    /// The job a change names: its label, and its domain when the label is
    /// in more than one.
    struct Target: ParsableArguments {
        @Argument(help: "The job's label.")
        var label: String

        @Option(name: .shortAndLong, help: Jobs.domainHelp, transform: Jobs.domainKind)
        var domain: LaunchDomain.Kind?

        @Flag(name: .shortAndLong, help: "Print JSON: whether it changed, and the job after.")
        var json = false

        func validate() throws {
            guard LaunchLabel(label) != nil else {
                throw ValidationError(
                    "\(label) is not a launchd label: letters, digits and . _ - +, not starting with -")
            }
        }

        /// Runs `operation` through `LaunchJobControl`, as the app and MCP
        /// do, and prints what launchd shows after.
        func perform(_ operation: LaunchJobControl.Operation) async throws {
            guard let label = LaunchLabel(label) else { throw ValidationError("\(self.label) is not a launchd label") }
            let change: LaunchJobControl.Change
            do {
                change = try await LaunchJobControl.system(own: DaemonService.ownJobs)
                    .perform(operation, label: label, domain: domain)
            } catch let refusal as LaunchJobControl.Refusal {
                throw CommandFailure("\(refusal)")
            } catch let failure as Launchctl.Failure {
                throw CommandFailure("\(failure)")
            }
            if json { return try printJSON(change, pretty: true) }
            print("\(change.id): \(Jobs.summary(change))")
            if let note = change.note { stderrLine("note: \(note)") }
        }
    }

    /// "running, pid 812", "nothing to do: not loaded", or "unconfirmed:
    /// running, pid 812" when launchd didn't show the change in time.
    static func summary(_ change: LaunchJobControl.Change) -> String {
        let state =
            switch change.job?.loaded {
            case .loaded(let pid?, _): "running, pid \(pid)"
            case .loaded(nil, _): "loaded, not running"
            case .notLoaded, nil: "not loaded"
            case .unknown: "state unknown"
            }
        let disabled = change.job?.disablement.isDisabled == true ? ", disabled" : ""
        let prefix = !change.changed ? "nothing to do: " : change.confirmed ? "" : "unconfirmed: "
        return prefix + state + disabled
    }

    struct Load: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Load a job's plist into its domain (launchctl bootstrap).",
            discussion: "A loaded job is left as it is. A disabled one is refused: enable it first.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.load) }
    }

    struct Unload: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Remove a job from its domain, stopping its process (launchctl bootout).",
            discussion: "Its plist stays; `load` loads it again. An unloaded job is left as it is.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.unload) }
    }

    struct Enable: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Let a disabled job load again (launchctl enable).",
            discussion: "Sets the domain's override; the plist is not changed.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.enable) }
    }

    struct Disable: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Keep a job from loading until enabled (launchctl disable).",
            discussion: "Sets the domain's override; a loaded job keeps running until unloaded.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.disable) }
    }

    struct Start: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Run a loaded job now (launchctl kickstart).",
            discussion: "A running job is left as it is.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.start) }
    }

    struct Restart: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "End a loaded job's process and run it again (launchctl kickstart -k).",
            discussion: "One that isn't running is started.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.restart) }
    }

    struct Stop: AsyncParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Send a job's process SIGTERM (launchctl kill).",
            discussion: "With KeepAlive, launchd runs it again: unload it to keep it stopped.")
        @OptionGroup var target: Target
        var json: Bool { target.json }
        func run() async throws { try await target.perform(.stop) }
    }
}
