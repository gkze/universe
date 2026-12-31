import ArgumentParser
import Darwin
import Foundation
import MeerkatKit

// MARK: - process

/// Acting on one process, as the app's process card does. The CLI is the
/// user, so it quits without the daemon (`ProcessQuit`).
struct ProcessCommand: ParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "process",
        abstract: "Act on or inspect one process, as the app's process card does.",
        subcommands: [Quit.self, FDs.self]
    )

    struct Quit: ParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            abstract: "Quit a process: an app is asked as the Dock asks it; anything else gets SIGTERM.",
            discussion: """
                With --started-at (Unix epoch milliseconds, as `meerkat sample --json` and process.top report \
                it), a pid reused by another process since is never touched. Without it, the process that has \
                the pid now is quit. An app can ask to save first, or decline. launchd and the process asking \
                are refused. Exits 1 when the process has exited, declined or isn't yours.
                """)

        @Argument(help: "The process id.") var pid: Int32
        @Option(name: [.customShort("S"), .long], help: "Its start time, in Unix epoch milliseconds.")
        var startedAt: Double?
        @Flag(name: .shortAndLong, help: "Force-quit: it can't save or clean up first.") var force = false
        @Flag(name: .shortAndLong, help: "Print JSON: the process and the outcome.") var json = false

        struct Reply: Encodable {
            let pid: Int32
            let startedAt: Double
            let name: String
            let outcome: ProcessQuit.Outcome
        }

        func validate() throws {
            guard pid > 0 else { throw ValidationError("a pid is positive") }
            if let startedAt, !ProcessIdentity.startedAtRange.contains(startedAt) {
                throw ValidationError("--started-at is Unix epoch milliseconds, like 1763712000000")
            }
        }

        func run() throws {
            let record =
                if let startedAt, let identity = ProcessIdentity(pid: pid, startedAt: startedAt) {
                    ProcessTable.record(of: identity)
                } else {
                    ProcessTable.record(pid: pid)
                }
            guard let record else {
                throw CommandFailure("no process \(pid)\(startedAt == nil ? "" : " started then")")
            }
            let outcome = ProcessQuit.quit(record.identity, force: force)
            if json {
                try printJSON(
                    Reply(pid: pid, startedAt: record.identity.startedAt, name: record.command, outcome: outcome))
            } else if outcome == .sent {
                print("\(force ? "force-quit" : "asked to quit"): \(record.command) (\(pid))")
            }
            if let problem = ProcessQuit.problem(outcome, name: "\(record.command) (\(pid))") {
                throw CommandFailure(problem)
            }
        }
    }

    struct FDs: ParsableCommand, JSONOutput {
        static let configuration = CommandConfiguration(
            commandName: "fds",
            abstract: "List open file descriptor counts (and optionally paths/sockets) for one process.",
            discussion: """
                Reads live file descriptors via libproc (PROC_PIDLISTFDS). Works unprivileged for your own \
                processes; exits non-zero if the process exited or belongs to another user. Pass --details \
                to resolve individual vnode paths and socket endpoints.
                """)

        @Argument(help: "The process id.") var pid: Int32
        @Option(name: [.customShort("S"), .long], help: "Its start time, in Unix epoch milliseconds.")
        var startedAt: Double?
        @Flag(name: [.customShort("d"), .long], help: "Resolve individual file paths and socket endpoints.")
        var details = false
        @Flag(name: .shortAndLong, help: "Print JSON.") var json = false

        struct Reply: Encodable {
            let pid: Int32
            let startedAt: Double
            let name: String
            let breakdown: FileDescriptorBreakdown
            let descriptors: [OpenFileDescriptor]?
        }

        func validate() throws {
            guard pid > 0 else { throw ValidationError("a pid is positive") }
            if let startedAt, !ProcessIdentity.startedAtRange.contains(startedAt) {
                throw ValidationError("--started-at is Unix epoch milliseconds, like 1763712000000")
            }
        }

        func run() throws {
            let record =
                if let startedAt, let identity = ProcessIdentity(pid: pid, startedAt: startedAt) {
                    ProcessTable.record(of: identity)
                } else {
                    ProcessTable.record(pid: pid)
                }
            guard let record else {
                throw CommandFailure("no process \(pid)\(startedAt == nil ? "" : " started then")")
            }
            let breakdown: FileDescriptorBreakdown
            let descriptors: [OpenFileDescriptor]?
            if details {
                guard let listed = FileDescriptorSampler.list(of: record.pid, includeDetails: true) else {
                    throw CommandFailure("could not read file descriptors for \(record.command) (\(pid))")
                }
                breakdown = FileDescriptorBreakdown(descriptors: listed)
                descriptors = listed
            } else {
                guard let counts = FileDescriptorSampler.breakdown(of: record.pid) else {
                    throw CommandFailure("could not read file descriptors for \(record.command) (\(pid))")
                }
                breakdown = counts
                descriptors = nil
            }
            if json {
                try printJSON(
                    Reply(
                        pid: record.pid, startedAt: record.identity.startedAt, name: record.command,
                        breakdown: breakdown, descriptors: descriptors),
                    pretty: true)
                return
            }
            print("\(terminalSafe(record.command)) (pid \(record.pid))  total \(breakdown.total)")
            print(
                "  vnode \(breakdown.vnode)  socket \(breakdown.socket)  pipe \(breakdown.pipe)"
                    + "  kqueue \(breakdown.kqueue)  other \(breakdown.other)")
            if let descriptors {
                print("")
                for item in descriptors {
                    let fdCol = padField("\(item.fd)", 6, right: true)
                    let kindCol = padField(item.kind.rawValue, 12)
                    let detail = item.detail.map { "  " + terminalSafe($0) } ?? ""
                    print("\(fdCol)  \(kindCol)\(detail)")
                }
            }
        }
    }
}
