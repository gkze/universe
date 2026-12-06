import Foundation

/// Which jobs a listing shows and in what order: one definition for every
/// surface, so the app, `meerkat jobs list` and `meerkat://jobs` filter,
/// search, sort and count the same way (docs/design/launchd.md, "Surfaces").
public struct LaunchJobQuery: Sendable, Equatable, Codable {
    /// Third party or macOS's own, by the job's origin.
    public enum Scope: String, Sendable, CaseIterable, Codable {
        case thirdParty = "third-party"
        case macOS = "macos"
        case all

        public func contains(_ origin: LaunchJob.Origin) -> Bool {
            switch self {
            case .thirdParty: origin.isThirdParty
            case .macOS: !origin.isThirdParty
            case .all: true
            }
        }

        public var title: String {
            switch self {
            case .thirdParty: "Third Party"
            case .macOS: "macOS"
            case .all: "All"
            }
        }
    }

    /// What a listing can be sorted by, one key per column.
    public enum SortKey: String, Sendable, CaseIterable, Codable {
        case label, kind, domain, loaded, pid, exit, enabled
        case loginItem = "login-item"
    }

    public var scope: Scope
    /// nil for every domain.
    public var domain: LaunchDomain.Kind?
    public var loadedOnly: Bool
    /// Matched against the label and the program, ignoring case.
    public var search: String
    public var sort: SortKey
    public var ascending: Bool

    public init(
        scope: Scope = .all, domain: LaunchDomain.Kind? = nil, loadedOnly: Bool = false, search: String = "",
        sort: SortKey = .label, ascending: Bool = true
    ) {
        self.scope = scope
        self.domain = domain
        self.loadedOnly = loadedOnly
        self.search = search
        self.sort = sort
        self.ascending = ascending
    }

    /// Whether `job` passes every filter.
    public func matches(_ job: LaunchJob) -> Bool {
        let search = search.trimmingCharacters(in: .whitespaces)
        return scope.contains(job.origin)
            && (domain.map { job.id.domain.kind == $0 } ?? true)
            && (!loadedOnly || job.loaded.isLoaded)
            && (search.isEmpty || job.id.label.rawValue.localizedCaseInsensitiveContains(search)
                || job.definition?.program?.localizedCaseInsensitiveContains(search) == true)
    }

    /// `jobs` in this query's order. Every key breaks ties by label, then
    /// domain, so an order is stable from one read to the next.
    public func sorted(_ jobs: [LaunchJob]) -> [LaunchJob] {
        jobs.sorted { lhs, rhs in
            switch Self.compare(lhs, rhs, by: sort) {
            case .orderedAscending: ascending
            case .orderedDescending: !ascending
            case .orderedSame: lhs.id < rhs.id
            }
        }
    }

    /// The jobs that pass, in order.
    public func apply(_ jobs: [LaunchJob]) -> [LaunchJob] { sorted(jobs.filter(matches)) }

    private static func compare(_ lhs: LaunchJob, _ rhs: LaunchJob, by key: SortKey) -> ComparisonResult {
        switch key {
        case .label: lhs.id.label.rawValue.localizedStandardCompare(rhs.id.label.rawValue)
        case .kind: lhs.origin.title.localizedStandardCompare(rhs.origin.title)
        case .domain: order(lhs.id.domain, rhs.id.domain)
        case .loaded: order(lhs.loaded.rank, rhs.loaded.rank)
        // A job with no process sorts after every pid.
        case .pid: order(lhs.loaded.pid.map(Int64.init) ?? .max, rhs.loaded.pid.map(Int64.init) ?? .max)
        case .exit: order(lhs.loaded.exitRank, rhs.loaded.exitRank)
        case .enabled: order(lhs.disablement.rank, rhs.disablement.rank)
        case .loginItem: order(lhs.loginItem.rank, rhs.loginItem.rank)
        }
    }

    private static func order<T: Comparable>(_ lhs: T, _ rhs: T) -> ComparisonResult {
        lhs < rhs ? .orderedAscending : lhs > rhs ? .orderedDescending : .orderedSame
    }
}

/// What a listing counts over the jobs a query leaves: the app's summary
/// strip, and `counts` in the CLI's and MCP's JSON.
public struct LaunchJobCounts: Sendable, Equatable, Codable {
    public var jobs = 0
    public var loaded = 0
    public var running = 0
    public var disabled = 0
    /// Loaded jobs whose last process failed (`LastExit.isFailure`).
    public var failed = 0

    public init(_ jobs: some Sequence<LaunchJob> = [LaunchJob]()) {
        for job in jobs { count(job) }
    }

    public mutating func count(_ job: LaunchJob) {
        jobs += 1
        if job.loaded.isLoaded { loaded += 1 }
        if job.loaded.pid != nil { running += 1 }
        if job.disablement.isDisabled == true { disabled += 1 }
        if case .loaded(_, let lastExit?) = job.loaded, lastExit.isFailure { failed += 1 }
    }
}

extension LaunchJob.Loaded {
    /// Running first, then loaded, not loaded, unknown.
    var rank: Int {
        switch self {
        case .loaded(let pid, _): pid == nil ? 1 : 0
        case .notLoaded: 2
        case .unknown: 3
        }
    }

    /// A failed exit first, then a clean one, then none.
    var exitRank: Int {
        guard case .loaded(_, let lastExit?) = self else { return 2 }
        return lastExit.isFailure ? 0 : 1
    }
}

extension LaunchJob.Disablement {
    /// Enabled, then disabled, then unknown.
    var rank: Int {
        switch isDisabled {
        case false?: 0
        case true?: 1
        case nil: 2
        }
    }
}

extension LaunchJob.LoginItem {
    /// Needing attention first: approval needed, then allowed, then the rest.
    var rank: Int {
        switch self {
        case .requiresApproval: 0
        case .allowed: 1
        case .notRegistered: 2
        case .notListed: 3
        case .notApplicable: 4
        }
    }
}

/// A query's answer as the CLI's `--json` and `meerkat://jobs` give it: the
/// query, what it counts, the jobs it leaves in order, and what the listing
/// could not read. One shape, so the two surfaces read alike.
public struct LaunchJobListing: Sendable, Equatable, Codable {
    public var query: LaunchJobQuery
    public var counts: LaunchJobCounts
    /// How many jobs the listing has before the query.
    public var total: Int
    public var jobs: [LaunchJob]
    public var problems: [String]

    public init(_ list: LaunchJobList, query: LaunchJobQuery) {
        let jobs = query.apply(list.jobs)
        self.query = query
        counts = LaunchJobCounts(jobs)
        total = list.jobs.count
        self.jobs = jobs
        problems = list.problems
    }
}
