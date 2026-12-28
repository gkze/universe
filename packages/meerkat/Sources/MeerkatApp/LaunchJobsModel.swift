import Foundation
import MeerkatIPC
import MeerkatKit
import Observation

/// Where the Launch Jobs page reads launchd: this Mac, or sample data's
/// made-up jobs, so a screenshot in sample mode shows none of the Mac's own
/// software (`AppState.Stand`).
struct LaunchJobsSource: Sendable {
    let list: @Sendable () async -> LaunchJobList
    let text: @Sendable (LaunchDefinition) -> Result<String, any Error>
    /// What the page's Load, Stop, Disable and the rest run: the same
    /// `LaunchJobControl` as `meerkat jobs start …` and MCP's `jobs_*` tools.
    var control: LaunchJobControl

    /// The app reads launchd itself, as the CLI does: it is the user, and the
    /// daemon would add a hop and no boundary (docs/design/launchd.md,
    /// "Surfaces").
    static let system = LaunchJobsSource(
        list: { await LaunchJobs.read(own: DaemonService.ownJobs) }, text: LaunchJobs.text(of:),
        control: .system(own: DaemonService.ownJobs))
}

/// The Launch Jobs page's state: the listing, read again while the page is
/// on screen, the query over it, the rows it leaves, and the selected job's
/// plist, and the changes the page asks `LaunchJobControl` for.
///
/// Filtering, searching, sorting and counting are `LaunchJobQuery`'s, the
/// same as `meerkat jobs list` and `meerkat://jobs`; this model only keeps
/// what they leave. The jobs are sorted once per listing or sort, off the
/// main actor for a new listing: a trace (2026-11-18) had sorting about
/// 1,100 labels by ICU collation on the main thread every 5 s. A scope,
/// domain, loaded-only or search change only filters that sorted list.
@MainActor
@Observable
final class LaunchJobsModel {
    /// launchd announces no change of a job's state, so the page reads it
    /// again on this interval while it shows.
    static let pollInterval: Duration = .seconds(5)

    private(set) var list: LaunchJobList?
    /// Set once, with the first listing: what the page's own body reads, so
    /// a new listing every poll does not re-run it (`LaunchJobsPage`).
    private(set) var hasListing = false
    /// Every job, in the query's order.
    private var sortedJobs: [LaunchJob] = []
    /// The rows the query leaves, in its order.
    private(set) var rows: [JobRow] = []
    /// The summary strip's counts, over the jobs shown.
    private(set) var counts = LaunchJobCounts()
    /// When the last read finished, changed or not: the strip's "updated N
    /// sec ago".
    private(set) var readAt: Date?
    var selection: LaunchJobID?
    /// The selected job's plist, as read when it was selected.
    private(set) var plist: PlistText?

    /// Quick status-strip filter pill toggled directly above the table.
    enum QuickFilter: Equatable {
        case loaded, running, disabled, failed

        func matches(_ job: LaunchJob) -> Bool {
            switch self {
            case .loaded:
                if case .loaded = job.loaded { return true }
                return false
            case .running:
                return job.loaded.pid != nil
            case .disabled:
                return job.disablement.isDisabled == true
            case .failed:
                if case .loaded(_, let exit?) = job.loaded { return exit.isFailure }
                return false
            }
        }
    }

    var search = "" {
        didSet { filterRows() }
    }
    var domain: LaunchDomain.Kind? {
        didSet { filterRows() }
    }
    var loadedOnly = false {
        didSet { filterRows() }
    }
    var quickFilter: QuickFilter? {
        didSet { filterRows() }
    }
    /// The scope the picker shows. The table follows it a main-queue turn
    /// later (`shownScope`), so the click commits only the picker's
    /// selection, whose slide the render server animates.
    var scope = LaunchJobQuery.Scope.thirdParty {
        didSet {
            guard scope != oldValue else { return }
            let scope = scope
            pendingScope = Task { @MainActor [weak self] in
                guard let self, self.scope == scope else { return }
                self.shownScope = scope
                self.filterRows()
            }
        }
    }
    /// The scope the rows and the table show.
    private(set) var shownScope = LaunchJobQuery.Scope.thirdParty
    /// The switch to `scope` not yet applied; tests await it.
    private(set) var pendingScope: Task<Void, Never>?
    /// A click on a column header sorts here, on the main actor: once per
    /// click, not once per poll.
    private(set) var sort = LaunchJobQuery.SortKey.label
    private(set) var ascending = true

    func sort(by key: LaunchJobQuery.SortKey, ascending: Bool) {
        guard key != sort || ascending != self.ascending else { return }
        sort = key
        self.ascending = ascending
        sortedJobs = query.sorted(sortedJobs)
        filterRows()
    }

    /// The query the rows show, as `meerkat jobs list` would take it.
    var query: LaunchJobQuery {
        LaunchJobQuery(
            scope: shownScope, domain: domain, loadedOnly: loadedOnly, search: search, sort: sort,
            ascending: ascending)
    }

    /// Whether the search or a filter hides any job of the scope, so an
    /// empty table says "no match" rather than "no jobs".
    var isFiltered: Bool {
        !search.trimmingCharacters(in: .whitespaces).isEmpty || domain != nil || loadedOnly || quickFilter != nil
    }
    var isSearching: Bool { !search.trimmingCharacters(in: .whitespaces).isEmpty }

    enum PlistText: Equatable {
        case text(String)
        case unreadable(String)
    }

    private let source: LaunchJobsSource
    /// Counts reads begun, so a slower read that finishes after a newer one
    /// (the poll and Refresh at once) does not replace the newer listing.
    private var reads = 0

    init(source: LaunchJobsSource) {
        self.source = source
    }

    /// The job a change is running on, so its buttons wait for it.
    private(set) var changing: LaunchJobID?
    /// The last change's failure, or its note (KeepAlive running a stopped
    /// job again), for the panel to show; cleared by the next change.
    private(set) var changeMessage: ChangeMessage?

    struct ChangeMessage: Equatable {
        let id: LaunchJobID
        let text: String
        let isError: Bool
    }

    /// What the panel and the context menu offer for a job.
    struct Offer: Equatable {
        /// The operations that would change it now.
        let allowed: [LaunchJobControl.Operation]
        /// Why it can't load, when it isn't loaded and Load isn't offered:
        /// it is disabled, or has no plist. Start and restart needing it
        /// loaded goes unsaid; the Load button says it.
        let loadHeld: LaunchJobControl.Refusal?
    }

    /// The operations `job` allows now, in the order the panel shows them,
    /// or why it allows none. Planned as `meerkat jobs` and MCP plan them.
    static func operations(for job: LaunchJob) -> Result<Offer, LaunchJobControl.Refusal> {
        var allowed: [LaunchJobControl.Operation] = []
        var loadHeld: LaunchJobControl.Refusal?
        for operation in LaunchJobControl.Operation.allCases {
            do throws(LaunchJobControl.Refusal) {
                if case .run = try LaunchJobControl.plan(operation, for: job) { allowed.append(operation) }
            } catch {
                // An operation the job's state rules out (start while not
                // loaded) isn't offered; one its owner rules out refuses all.
                switch error {
                case .notLoaded: continue
                case .disabled, .noPlist: if operation == .load { loadHeld = error }
                default: return .failure(error)
                }
            }
        }
        return .success(Offer(allowed: allowed, loadHeld: loadHeld))
    }

    /// An operation waiting for the person to confirm it.
    struct PendingChange: Equatable {
        let id: LaunchJobID
        let operation: LaunchJobControl.Operation
        /// What the confirmation offers instead, and why: Unload, for
        /// stopping a KeepAlive job that launchd would run again
        /// (`LaunchJobControl.remedy`, whose words the CLI and MCP report).
        var instead: LaunchJobControl.Operation? = nil
        var insteadNote: String? = nil
    }

    var pendingConfirmation: PendingChange?

    func job(_ id: LaunchJobID) -> LaunchJob? { list?.jobs.first { $0.id == id } }

    /// A button's or menu item's choice: one that ends a process waits for
    /// the page's confirmation, the rest run now. The job is selected, so
    /// the panel shows the change's progress and what it said, also for a
    /// row the context menu acted on without selecting it.
    func request(_ operation: LaunchJobControl.Operation, on id: LaunchJobID) {
        selection = id
        if operation.asks {
            let remedy = LaunchJobControl.remedy(operation, for: job(id))
            pendingConfirmation = PendingChange(
                id: id, operation: operation, instead: remedy?.operation, insteadNote: remedy?.note)
        } else {
            Task { await perform(operation, on: id) }
        }
    }

    /// Runs `operation` on `id`, then reads the listing again so the table
    /// and panel show launchd's state after. One change runs at a time: the
    /// panel and the context menu offer none while one runs, and a request
    /// that still arrives says so rather than vanishing.
    func perform(_ operation: LaunchJobControl.Operation, on id: LaunchJobID) async {
        if let busy = changing {
            // A repeat on the job already changing is covered by that change.
            if busy != id {
                changeMessage = ChangeMessage(
                    id: id, text: "Wait for the change to \(busy.label) to finish, then try again.",
                    isError: true)
            }
            return
        }
        changing = id
        changeMessage = nil
        defer { changing = nil }
        do {
            let change = try await source.control.perform(operation, label: id.label, domain: id.domain.kind)
            if let note = change.note {
                changeMessage = ChangeMessage(id: id, text: note, isError: false)
            }
        } catch {
            changeMessage = ChangeMessage(id: id, text: "\(error)", isError: true)
        }
        await refresh()
    }

    var selectedJob: LaunchJob? { selection.flatMap(job) }

    /// Runs while the page is on screen; cancelled with the page's task.
    func watch() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: Self.pollInterval)
        }
    }

    func refresh() async {
        reads += 1
        let read = reads
        let fresh = await source.list()
        guard read == reads else { return }
        readAt = .now
        let old = list
        let query = query
        // An unchanged listing is not assigned, so the table does not redraw
        // every poll; a changed one arrives sorted.
        let sorted = await Task.detached { fresh == old ? nil : query.sorted(fresh.jobs) }.value
        guard read == reads, let sorted else { return }
        list = fresh
        if !hasListing { hasListing = true }
        // A selected job that left the listing (an app removed it, or it
        // was loaded without a plist and is now unloaded) closes the panel
        // rather than leaving it open and empty.
        if let selection, job(selection) == nil { self.selection = nil }
        // A header clicked while the jobs were sorted sorts them again.
        sortedJobs = query.sort == sort && query.ascending == ascending ? sorted : self.query.sorted(sorted)
        filterRows()
    }

    /// Reads the selected job's plist again, off the main actor. Called from
    /// the page's task for the selection, which is cancelled when the
    /// selection changes: a cancelled read's text is dropped, so a slow read
    /// cannot show one job's plist under another.
    func loadPlist() async {
        plist = nil
        guard let definition = selectedJob?.definition else { return }
        let source = source
        let result = await Task.detached { source.text(definition) }.value
        guard !Task.isCancelled else { return }
        plist =
            switch result {
            case .success(let text): .text(text)
            case .failure(let error): .unreadable("\(error)")
            }
    }

    private func filterRows() {
        let query = query
        let base = sortedJobs.filter(query.matches)
        counts = LaunchJobCounts(base)
        let shown = quickFilter.map { filter in base.filter(filter.matches) } ?? base
        rows = shown.map(JobRow.init)
    }
}

/// A job as the table shows it: each column's text and look, decided once
/// when the row is built. The order and the filters are `LaunchJobQuery`'s.
struct JobRow: Identifiable, Equatable {
    enum State: Equatable {
        case running, loaded, notLoaded, unknown
    }

    enum Enabled: Equatable {
        case on, disabled, unknown
    }

    let id: LaunchJobID
    let label: String
    let origin: LaunchJob.Origin
    let kind: String
    let state: State
    let pid: String
    let lastExit: String
    let exitFailed: Bool
    let enabled: Enabled
    let loginItem: LaunchJob.LoginItem
    let loginItemTitle: String
    let path: String?

    init(_ job: LaunchJob) {
        id = job.id
        label = job.id.label.rawValue
        origin = job.origin
        kind = job.origin.title
        state =
            switch job.loaded {
            case .loaded(let pid, _): pid == nil ? .loaded : .running
            case .notLoaded: .notLoaded
            case .unknown: .unknown
            }
        pid = job.loaded.pid.map(String.init) ?? "—"
        lastExit = job.loaded.lastExitText ?? "—"
        if case .loaded(_, let exit?) = job.loaded { exitFailed = exit.isFailure } else { exitFailed = false }
        enabled =
            switch job.disablement.isDisabled {
            case false?: .on
            case true?: .disabled
            case nil: .unknown
            }
        loginItem = job.loginItem
        loginItemTitle = job.loginItem.title
        path = job.definition?.path
    }
}

extension LaunchJob.Loaded {
    /// The last exit as a person reads it; nil when there is none.
    var lastExitText: String? {
        guard case .loaded(_, let lastExit?) = self else { return nil }
        switch lastExit {
        case .status(let code): return String(code)
        case .signal(let number): return "Signal \(number)"
        // A word for the narrow Exit column; the panel says more
        // (`lastExitDetail`).
        case .jetsam: return "Jetsam"
        case .idleExit: return "Idle"
        case .reason(let reason): return "(\(reason))"
        }
    }
}

extension LaunchJob.LoginItem {
    var title: String {
        switch self {
        case .allowed: "Allowed"
        case .requiresApproval: "Needs OK"
        case .notRegistered: "Not Registered"
        case .notListed: "Not Listed"
        case .notApplicable: ""
        }
    }
}

extension LaunchJobControl.Operation {
    /// Ending a process asks first, as quitting one does.
    var asks: Bool { self == .unload || self == .restart || self == .stop }
}
