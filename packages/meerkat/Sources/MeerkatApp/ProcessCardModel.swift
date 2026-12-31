import Foundation
import MeerkatIPC
import MeerkatKit
import Observation

enum DisplayName {
    static func process(_ path: String) -> String {
        (path as NSString).lastPathComponent
    }

    /// "~/Library/Application Support/Example" -> "Application Support/Example"
    static func cluster(_ path: String) -> String {
        var s = path
        if s.hasPrefix("~/Library/") { s = String(s.dropFirst("~/Library/".count)) }
        return s.count > 34 ? "…" + s.suffix(32) : s
    }
}

/// The process a card is about: one instance, so a reused pid is not it.
struct ProcessTarget: Hashable, Identifiable {
    let identity: ProcessIdentity
    let name: String
    let path: String?
    let uid: UInt32

    var id: Self { self }
    var pid: Int32 { identity.pid }
    /// Unix epoch milliseconds.
    var startedAt: Double { identity.startedAt }

    /// Nil for a row whose start time no process can have: it names no
    /// instance, so it opens no card.
    init?(_ p: ProcessDelta) {
        guard let identity = p.identity else { return nil }
        self.identity = identity
        name = DisplayName.process(p.name)
        path = p.path
        uid = p.uid
    }
}

/// Follows one process with `process.sample` while its card is open: the
/// tiles' numbers and their last minute, and the helpers it runs.
@MainActor
@Observable
final class ProcessCardModel {
    let target: ProcessTarget
    private(set) var latest: ProcessDelta?
    private(set) var running = true
    private(set) var cpu = ProcessCardModel.tileSeries
    private(set) var memory = ProcessCardModel.tileSeries
    private(set) var energy = ProcessCardModel.tileSeries
    private(set) var disk = ProcessCardModel.tileSeries
    /// Direct children now: what "helpers" means here.
    private(set) var helpers: [String] = []
    /// Open file descriptors by kernel type for the user’s own processes.
    private(set) var fdBreakdown: FileDescriptorBreakdown?
    private(set) var problem: String?

    private let client: any DaemonConnection
    private let retry: FeedRetry
    private let back: DaemonReturn
    /// Whether the process still runs, checked before following it again.
    private let isRunning: @Sendable (ProcessIdentity) -> Bool
    private var task: Task<Void, Never>?
    private var samples = 0
    /// Seconds between the card's samples, and how many its tiles chart:
    /// the last minute.
    private static let interval = 1.0
    private static let history = 60
    private static var tileSeries: RollingSeries<Double> { RollingSeries(capacity: history, spacing: interval) }

    init(
        target: ProcessTarget, client: any DaemonConnection, retry: FeedRetry = FeedRetry(),
        back: DaemonReturn = DaemonReturn(),
        isRunning: @escaping @Sendable (ProcessIdentity) -> Bool = { identity in
            ProcessTable.record(of: identity) != nil
        }
    ) {
        self.target = target
        self.client = client
        self.retry = retry
        self.back = back
        self.isRunning = isRunning
    }

    /// Follows the process until it exits. A feed the daemon refuses or
    /// ends, a lost connection, or a feed that ends with no word while the
    /// process runs is the card's `problem`, and the card follows it again
    /// (`follow`); the next sample clears it. A process that has exited
    /// meanwhile is not followed again.
    func start() {
        guard task == nil else { return }
        refreshHelpers()
        let client = client
        let identity = target.identity
        let parameters = ProcessSampleParameters(
            pid: identity.pid, startedAt: identity.startedAt, interval: Self.interval)
        let (retry, back, isRunning) = (retry, back, self.isRunning)
        task = Task { [weak self] in
            await follow(
                retry: retry, back: back,
                subscribe: { try await client.events(ProcessSampleEvent.self, parameters: parameters) },
                event: { sample in
                    guard let self else { return false }
                    if self.problem != nil { self.problem = nil }
                    self.apply(sample.0)
                    return sample.0.running
                },
                stopped: { end in
                    guard let self else { return false }
                    guard isRunning(identity) else {
                        self.running = false
                        self.problem = nil
                        return false
                    }
                    switch end {
                    case .ended(nil): self.problem = "meerkatd stopped following this process"
                    case .notSubscribed(let fault), .ended(let fault?): self.problem = fault.description
                    }
                    return true
                })
        }
    }

    func stop() {
        task?.cancel()
        task = nil
    }

    private func apply(_ payload: ProcessSamplePayload) {
        running = payload.running
        guard let p = payload.process else { return }
        latest = p
        samples += 1
        cpu.append(p.cpuPct)
        // Another user's process reports CPU only: a counter this user
        // can't read adds no point, so its tile shows "–" over an empty
        // chart rather than a line at a zero nobody measured.
        if let footprint = p.footprintMB { memory.append(footprint) }
        if let watts = p.energyWatts { energy.append(watts) }
        if let written = p.diskWriteMBps { disk.append(written) }
        if samples % 5 == 1 { refreshHelpers() }
    }

    private func refreshHelpers() {
        let identity = target.identity
        // An unreadable table keeps the last list rather than showing none.
        guard let table = try? ProcessTable.all() else { return }
        // Only while this instance runs: another process may hold its pid
        // (or, in sample mode, never did).
        guard table.contains(where: { $0.identity == identity }) else {
            helpers = []
            fdBreakdown = nil
            return
        }
        helpers = table.filter { $0.parentPid == identity.pid }.map(\.command).sorted()
        fdBreakdown = FileDescriptorSampler.breakdown(of: identity.pid)
    }
}
