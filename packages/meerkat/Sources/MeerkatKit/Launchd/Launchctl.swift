import Darwin
import Foundation

/// The one way Meerkat runs `/bin/launchctl` (docs/design/launchd.md,
/// "Talking to launchd"): through `ChildProcess`, so each run has a
/// deadline, its own process group and bounded output, and with arguments
/// built only from validated domains and labels.
///
/// `launchctl` is the only supported way to act on a job Meerkat does not
/// own; `SMAppService` manages only jobs inside the calling app's bundle.
/// The output of `print` is "NOT API" (launchctl(1)), so `domain(_:)` parses
/// it best-effort and leaves what it cannot read unknown. A mutation runs
/// launchctl and judges the run by its exit status, but what to run, and
/// whether to run anything, is planned from that parsed state
/// (`LaunchJobControl`): an unknown state refuses the change rather than
/// guessing, and the change is read back from it rather than assumed.
public enum Launchctl {
    public static let path = "/bin/launchctl"
    /// launchctl answers in milliseconds; a run this long has hung.
    public static let timeout: Double = 10
    /// `kickstart` waits out the job's respawn throttle (`ThrottleInterval`,
    /// 10 s by default) before it returns: `kickstart -k` on a job started
    /// moments before took 10.03 s, twice (macOS 27.2, 2026-11-23). So it
    /// gets the throttle and `timeout` again, or a restart launchd will
    /// carry out reads as a hang.
    public static let kickstartTimeout: Double = 30

    /// How long `arguments` may take before the run counts as hung.
    static func deadline(for arguments: [String]) -> Double {
        arguments.first == "kickstart" ? kickstartTimeout : timeout
    }
    /// Each stream's limit. `print gui/<uid>` is about 130 KB today.
    public static let outputLimit = 4 << 20

    /// launchctl's exit status for "Could not find service" (observed on
    /// macOS 27.2).
    public static let notFoundStatus: Int32 = 113

    public enum Failure: Error, Equatable, CustomStringConvertible {
        /// launchctl did not finish within its deadline and was ended.
        case timedOut([String])
        /// It exited non-zero, or a signal ended it (`status` nil); `message`
        /// is its own, as it gave it.
        case failed([String], status: Int32?, message: String)

        public var description: String {
            switch self {
            case .timedOut(let arguments):
                let seconds = Int(deadline(for: arguments))
                return "launchctl \(arguments.joined(separator: " ")) did not finish within \(seconds) s"
            case .failed(let arguments, let status, let message):
                let how = status.map { "exited \($0)" } ?? "was ended by a signal"
                return "launchctl \(arguments.joined(separator: " ")) \(how)\(message.isEmpty ? "" : ": \(message)")"
            }
        }
    }

    // MARK: - Reading

    /// What `print <domain>` reports of its jobs: each loaded job's process,
    /// and the domain's overrides. Either is nil when its block is missing
    /// from the output, which a release that changes the format would do.
    public struct DomainReport: Sendable, Equatable {
        public var services: [LaunchLabel: LaunchJob.Loaded]?
        public var overrides: [LaunchLabel: Bool]?
        /// Rows of either block that did not parse, or named a label outside
        /// `LaunchLabel`'s set: skipped, and counted so a listing can say so.
        public var skippedRows: Int

        public init(services: [LaunchLabel: LaunchJob.Loaded]?, overrides: [LaunchLabel: Bool]?, skippedRows: Int) {
            self.services = services
            self.overrides = overrides
            self.skippedRows = skippedRows
        }
    }

    /// `launchctl print <domain>`, parsed (`DomainReport.parse`). One run
    /// gives both blocks from the same moment: its `disabled services` block
    /// is what `print-disabled` prints (compared on macOS 27.2 for `gui`,
    /// `user` and `system`).
    public static func domain(_ domain: LaunchDomain) async throws -> DomainReport {
        DomainReport.parse(try await run(["print", domain.target]).stdout)
    }

    /// Whether launchd holds `job`: `print <job>` succeeds, or reports it
    /// missing. Any other outcome is a failure, not an answer.
    public static func isLoaded(_ job: LaunchJobID) async throws -> Bool {
        let arguments = ["print", job.target]
        let result = try await run(arguments, accepting: [0, notFoundStatus])
        return result.status == 0
    }

    // MARK: - Acting

    /// `bootout`: removes `job` from its domain, stopping its process.
    public static func bootout(_ job: LaunchJobID) async throws {
        _ = try await run(["bootout", job.target])
    }

    /// `kickstart`: starts `job`; with `restart`, ends a running process
    /// first (`-k`). launchd may hold a respawn for the job's throttle
    /// interval, 10 s by default.
    public static func kickstart(_ job: LaunchJobID, restart: Bool = false) async throws {
        _ = try await run(["kickstart"] + (restart ? ["-k"] : []) + [job.target])
    }

    // MARK: - Running

    /// Runs launchctl with `arguments` and an empty environment, and returns
    /// what it printed when its exit status is one of `accepting`.
    @discardableResult
    static func run(_ arguments: [String], accepting: Set<Int32> = [0]) async throws -> ExecResult {
        let result = try await ChildProcess.run(
            path: path, arguments: arguments, environment: [:], stdin: nil, timeout: deadline(for: arguments),
            outputLimit: outputLimit)
        if result.timedOut { throw Failure.timedOut(arguments) }
        guard let status = result.status, accepting.contains(status) else {
            let message = (result.stderr.isEmpty ? result.stdout : result.stderr)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            throw Failure.failed(arguments, status: result.status, message: String(message.prefix(1000)))
        }
        return result
    }
}

extension Launchctl.DomainReport {
    /// Parses `launchctl print <domain>`'s `services` and `disabled services`
    /// blocks. Pure, so recorded output from each release can be tested.
    ///
    /// A `services` row is `<pid> <last exit> <label>`: pid 0 when not
    /// running, last exit `-` when it has not exited, a negative one the
    /// signal that ended it. A `disabled services` row is
    /// `"<label>" => enabled|disabled`.
    public static func parse(_ text: String) -> Self {
        var skipped = 0
        let services = block("services", in: text).map { rows in
            var services: [LaunchLabel: LaunchJob.Loaded] = [:]
            for row in rows {
                guard let (label, loaded) = service(row) else {
                    skipped += 1
                    continue
                }
                services[label] = loaded
            }
            return services
        }
        let overrides = block("disabled services", in: text).map { rows in
            var overrides: [LaunchLabel: Bool] = [:]
            for row in rows {
                guard let (label, disabled) = override(row) else {
                    skipped += 1
                    continue
                }
                overrides[label] = disabled
            }
            return overrides
        }
        return Self(services: services, overrides: overrides, skippedRows: skipped)
    }

    /// The rows of the top-level block `name`, which opens with a line of one
    /// tab, `name = {`, and closes with a line of one tab, `}`; nil when the
    /// output has no such block or it never closes. Tolerates `\r\n` and
    /// trailing spaces on block delimiters.
    private static func block(_ name: String, in text: String) -> [Substring]? {
        // Normalize CRLF first: Swift treats "\r\n" as a single Character, so
        // splitting on "\n" would skip CRLF line breaks.
        let normalized = text.replacingOccurrences(of: "\r\n", with: "\n")
        let lines = normalized.split(separator: "\n", omittingEmptySubsequences: false)
        let openHeader = "\t\(name) = {"
        guard
            let open = lines.firstIndex(where: {
                $0.hasPrefix(openHeader) && $0.dropFirst(openHeader.count).allSatisfy(\.isWhitespace)
            }),
            let close = lines[(open + 1)...].firstIndex(where: {
                $0.hasPrefix("\t}") && $0.dropFirst(2).allSatisfy(\.isWhitespace)
            })
        else { return nil }
        return lines[(open + 1)..<close].filter { !$0.allSatisfy(\.isWhitespace) }
    }

    private static func service(_ row: Substring) -> (LaunchLabel, LaunchJob.Loaded)? {
        let fields = row.split(whereSeparator: \.isWhitespace)
        guard fields.count == 3, let pid = pid_t(fields[0]), pid >= 0, let label = LaunchLabel(String(fields[2]))
        else { return nil }
        guard let lastExit = lastExit(fields[1]) else { return nil }
        return (label, .loaded(pid: pid == 0 ? nil : pid, lastExit: lastExit))
    }

    /// A services row's last exit: `-` for none, a status, a negative
    /// signal, or a reason in parentheses. nil, skipping the row, for
    /// anything else.
    private static func lastExit(_ field: Substring) -> LaunchJob.LastExit?? {
        switch field {
        case "-": return .some(nil)
        case "(jt)": return .jetsam
        case "(pe)": return .idleExit
        default: break
        }
        if let code = Int32(field) { return code < 0 ? .signal(code == Int32.min ? 0 : -code) : .status(code) }
        // Short and only letters, so what launchd prints can't carry more
        // than a code into a listing.
        let reason = field.dropFirst().dropLast()
        guard field.hasPrefix("("), field.hasSuffix(")"), (1...8).contains(reason.count),
            reason.allSatisfy({ $0.isASCII && $0.isLetter })
        else { return nil }
        return .reason(String(reason))
    }

    private static func override(_ row: Substring) -> (LaunchLabel, Bool)? {
        let parts = row.trimmingCharacters(in: .whitespaces).components(separatedBy: " => ")
        guard parts.count == 2, parts[0].count >= 2, parts[0].hasPrefix("\""), parts[0].hasSuffix("\""),
            let label = LaunchLabel(String(parts[0].dropFirst().dropLast()))
        else { return nil }
        switch parts[1] {
        case "disabled": return (label, true)
        case "enabled": return (label, false)
        default: return nil
        }
    }
}
