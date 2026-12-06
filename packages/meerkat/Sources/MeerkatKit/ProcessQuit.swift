import AppKit
import Darwin

/// Quitting one process instance: the app's Quit and Force Quit, `meerkat
/// process quit` and MCP's `process_quit` all come here, so they check the
/// same things and say the same when it fails.
public enum ProcessQuit {
    public enum Outcome: String, Sendable, Equatable, Codable {
        /// The app was asked, or the signal sent; whether it quits is up to it.
        case sent
        /// No process with this pid and start time: it has exited, and the
        /// pid may be another process's now.
        case exited
        /// The app didn't take the request.
        case declined
        /// It isn't this user's process.
        case notPermitted = "not-permitted"
        /// launchd, or the process asking: quitting either is never meant.
        case refused
        /// `kill` failed for another reason.
        case failed
    }

    /// Whether the process is an app, which is asked to quit rather than
    /// signalled.
    public static func isApp(_ pid: pid_t) -> Bool {
        NSRunningApplication(processIdentifier: pid) != nil
    }

    /// Asks an app to quit the way the Dock does, or sends SIGTERM to
    /// anything else; `force` force-terminates an app and sends SIGKILL to
    /// anything else. The pid is checked against the start time first, so a
    /// reused pid is never signalled.
    public static func quit(_ identity: ProcessIdentity, force: Bool) -> Outcome {
        guard identity.pid > 1, identity.pid != getpid() else { return .refused }
        guard ProcessTable.record(of: identity) != nil else { return .exited }
        if let app = NSRunningApplication(processIdentifier: identity.pid) {
            return (force ? app.forceTerminate() : app.terminate()) ? .sent : .declined
        }
        guard kill(identity.pid, force ? SIGKILL : SIGTERM) != 0 else { return .sent }
        return errno == EPERM ? .notPermitted : errno == ESRCH ? .exited : .failed
    }

    /// What to tell the person, nil when there's nothing to say.
    public static func problem(_ outcome: Outcome, name: String) -> String? {
        switch outcome {
        case .sent: nil
        case .exited: "\(name) has already exited."
        case .declined: "\(name) didn't accept the request to quit."
        case .notPermitted: "Couldn't quit \(name): it isn't your process."
        case .refused: "\(name) can't be quit from Meerkat."
        case .failed: "Couldn't quit \(name)."
        }
    }
}
