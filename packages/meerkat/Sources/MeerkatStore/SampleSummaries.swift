import MeerkatKit

/// A metric's values summarized: the median and the observed range.
public struct Spread: Codable, Sendable, Equatable {
    public let median: Double
    public let min: Double
    public let max: Double

    /// Nil when there are no values: unknown is not zero.
    public init?(_ values: [Double]) {
        guard let low = values.min(), let high = values.max(), let median = values.median else { return nil }
        self.median = median
        min = low
        max = high
    }

    /// Each metric of `SampleMetric` that any of `samples` has, by name.
    public static func byMetric(_ samples: [[String: Double]]) -> [String: Spread] {
        var spreads: [String: Spread] = [:]
        for metric in SampleMetric.allCases {
            spreads[metric.rawValue] = Spread(samples.compactMap { $0[metric.rawValue] })
        }
        return spreads
    }
}

/// What `meerkat compare` and MCP's `samples_compare` report: each label's
/// medians and ranges, and for exactly two labels the change between them
/// and the warnings that say whether it means anything. One owner, so the
/// CLI's table and the JSON agents read can't disagree.
///
/// A single sample can't detect a change: on a loaded host total CPU varies
/// 2.4x run to run. Only medians over several samples whose ranges don't
/// overlap mean anything, and even then a metric whose own spread is
/// comparable to the change is flagged.
public struct SampleComparison: Codable, Sendable, Equatable {
    public struct Label: Codable, Sendable, Equatable {
        public let label: String
        public let count: Int
        /// By metric name; a metric no sample of the label has is absent.
        public let metrics: [String: Spread]

        /// Whether the store had any sample under the label: one it hasn't
        /// is a mistake each surface reports.
        public var hasSamples: Bool { count >= 1 }
    }

    /// The second label's median minus the first's.
    public struct Change: Codable, Sendable, Equatable {
        public let change: Double
        /// Relative to the first label's median; nil when that is zero.
        public let percent: Double?
    }

    /// In the order the labels first appear.
    public let labels: [Label]
    /// From the first label to the second, by metric; nil unless there are
    /// exactly two labels.
    public let delta: [String: Change]?
    /// Metrics whose two ranges overlap: not separable at this sample count.
    public let overlapping: [String]
    /// Metrics that spread by more than half their median within a label:
    /// more samples or a longer window are needed.
    public let noisy: [String]
    /// Metrics that held one value under both labels, the same one: as far
    /// as these samples show, the change made no difference to them. Not
    /// "separable", which a reader would take as a result.
    public let unchanged: [String]

    /// Groups `records` by label, in the order labels first appear.
    public init(_ records: [StoredMetrics]) {
        var order: [String] = []
        var byLabel: [String: [[String: Double]]] = [:]
        for record in records {
            if byLabel[record.label] == nil { order.append(record.label) }
            byLabel[record.label, default: []].append(record.metrics)
        }
        self.init(order.map { ($0, byLabel[$0] ?? []) })
    }

    /// `labels` from `store`, in that order, the first the baseline, each
    /// over its newest `limit` samples or, without one, all of them: the one
    /// selection `meerkat compare -l`, the app's Samples page and MCP's
    /// `samples_compare` make. A label with no samples has a count of 0,
    /// which each surface reports in its own way.
    public init(_ store: SampleStore, labels: [String], limit: Int? = nil) throws {
        self.init(
            try labels.map { label in
                (label, try store.recentMetrics(label: label, limit: limit ?? .max).map(\.metrics.metrics))
            })
    }

    /// `groups` are each label's samples, in the order to report them.
    public init(_ groups: [(label: String, samples: [[String: Double]])]) {
        let names = SampleMetric.allCases.map(\.rawValue)
        let labels = groups.map {
            Label(label: $0.label, count: $0.samples.count, metrics: Spread.byMetric($0.samples))
        }
        self.labels = labels

        guard groups.count == 2 else {
            delta = nil
            overlapping = []
            noisy = []
            unchanged = []
            return
        }
        let (first, second) = (labels[0].metrics, labels[1].metrics)
        var delta: [String: Change] = [:]
        var overlapping: [String] = []
        var unchanged: [String] = []
        for name in names {
            guard let a = first[name], let b = second[name] else { continue }
            let change = b.median - a.median
            delta[name] = Change(change: change, percent: a.median == 0 ? nil : change / abs(a.median) * 100)
            // Constants on both sides (swap pinned at one page count) aren't
            // "overlapping": two different ones are separable, and the same
            // one is unchanged.
            if a.min == a.max && b.min == b.max {
                if a.median == b.median { unchanged.append(name) }
                continue
            }
            if a.min <= b.max && b.min <= a.max { overlapping.append(name) }
        }
        self.delta = delta
        self.overlapping = overlapping
        self.unchanged = unchanged
        noisy = names.filter { name in
            labels.contains { label in
                guard let spread = label.metrics[name] else { return false }
                return (spread.max - spread.min) / Swift.max(abs(spread.median), 1) > 0.5
            }
        }
    }
}

/// One label of a store, as `meerkat analyze` and `meerkat://samples`
/// report it: how many samples, and the spread of the machine-wide
/// metrics. A metric no sample of the label has is nil: CPU is stored as
/// NULL when it could not be measured, and unknown is not zero.
public struct LabelSummary: Codable, Sendable, Equatable, Identifiable {
    public let label: String
    public let count: Int
    /// Machine-wide, percent of all cores.
    public let cpuUsagePct: Spread?
    public let compressedGB: Spread?
    public let swapGB: Spread?

    public init(_ metrics: SampleStore.LabelMetrics) {
        label = metrics.label
        count = metrics.count
        cpuUsagePct = Spread(metrics.cpu)
        compressedGB = Spread(metrics.compressedGB)
        swapGB = Spread(metrics.swapGB)
    }

    public var id: String { label }
}

/// What a store holds: each label's spread, and each process's CPU across
/// the samples it appears in. `meerkat analyze`, `meerkat://analysis` and
/// the app's Samples page read this one summary.
public struct SampleAnalysis: Codable, Sendable, Equatable {
    public struct Process: Codable, Sendable, Equatable, Identifiable {
        public let name: String
        /// Percent of one core: the mean over the samples it was in, and the most.
        public let meanCPUPct: Double
        public let peakCPUPct: Double
        /// How many samples it was in.
        public let seen: Int

        public var id: String { name }
    }

    public let records: Int
    /// Most samples first.
    public let labels: [LabelSummary]
    /// Busiest first.
    public let processes: [Process]

    /// Processes are grouped by their short name, which the sampler gives
    /// every row (`ProcessCounters.name`), so one program's instances and
    /// runs are one line.
    public init(labels: [SampleStore.LabelMetrics], usage: [SampleStore.ProcessUsage]) {
        var grouped: [String: (values: [Double], peak: Double, samples: Set<Int>)] = [:]
        for row in usage {
            var entry = grouped[row.name] ?? (values: [], peak: 0, samples: [])
            entry.values.append(row.cpuPct)
            entry.peak = Swift.max(entry.peak, row.cpuPct)
            entry.samples.insert(row.sampleID)
            grouped[row.name] = entry
        }
        processes = grouped.map { name, entry in
            Process(
                name: name, meanCPUPct: entry.values.reduce(0, +) / Double(Swift.max(1, entry.values.count)),
                peakCPUPct: entry.peak, seen: entry.samples.count)
        }
        // Ties by name, so the order doesn't depend on the dictionary's.
        .sorted { ($0.meanCPUPct, $1.name) > ($1.meanCPUPct, $0.name) }
        records = labels.reduce(0) { $0 + $1.count }
        self.labels = labels.sorted { $0.count > $1.count }.map(LabelSummary.init)
    }

    /// The whole store's.
    public init(_ store: SampleStore) throws {
        self.init(labels: try store.labelMetrics(), usage: try store.processUsage())
    }
}
