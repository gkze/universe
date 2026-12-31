import Foundation
import MeerkatIPC
import MeerkatKit
import MeerkatStore
import Observation

/// Where the Samples page reads: the daemon's sample store, the one rules
/// record to (`(yield* Store).record`) and `meerkat://analysis` reads, or
/// sample data's made-up one.
struct SampleStoreSource: Sendable {
    /// Shown under the page, so a person knows which file this is.
    let path: String
    /// nil while there is no store yet: nothing has recorded a sample.
    let analysis: @Sendable () throws -> SampleAnalysis?
    /// Two labels' samples compared, the first as the baseline.
    let compare: @Sendable (_ before: String, _ after: String) throws -> SampleComparison

    var record: (@Sendable (SystemSampler.Options, String, Int?) async throws -> Void)?
    var history: (@Sendable (String, Int) throws -> [SampleStore.TimedSample])?

    /// Reads never create a store. Only an explicit recording opens it for writing.
    static func store(at url: URL, configuration: URL = DaemonPaths.standard().configurationFile) -> SampleStoreSource {
        let path = url.path
        @Sendable func open() throws -> SampleStore? {
            FileManager.default.fileExists(atPath: path) ? try SampleStore(readingFrom: path) : nil
        }
        return SampleStoreSource(
            path: path,
            analysis: { try open().map { try SampleAnalysis($0) } },
            compare: { before, after in
                try open().map { try SampleComparison($0, labels: [before, after]) }
                    ?? SampleComparison([(before, []), (after, [])])
            },
            record: { options, label, retain in
                let sample = try await SystemSampler.sample(options)
                try Task.checkCancellation()
                let budget = try MeerkatConfiguration.recordingBudget(
                    file: configuration)
                try await SampleStore.save(
                    sample, at: path, limits: .init(budget), label: label, retain: retain)
            }, history: { label, limit in try open()?.history(label: label, limit: limit) ?? [] })
    }
}

/// The Samples page's state: the store's analysis (labels and processes),
/// and a comparison of two labels, as `meerkat analyze` and `meerkat compare
/// -l before -l after` report them.
@MainActor
@Observable
final class SamplesModel {
    enum Section: String, CaseIterable, Identifiable {
        case labels, compare, processes
        var id: Self { self }
        var title: String {
            switch self {
            case .labels: "Labels"
            case .compare: "Compare"
            case .processes: "Processes"
            }
        }
    }

    enum Load: Equatable {
        case reading
        /// No store at the path yet.
        case empty
        case loaded(SampleAnalysis)
        case failed(String)
    }

    let source: SampleStoreSource
    var section: Section = .labels
    private(set) var load: Load = .reading
    /// A new choice clears the last result and its error; the page's task
    /// for the pair compares again (`SamplesPage`).
    var before: String? { didSet { if before != oldValue { clearComparison() } } }
    var after: String? { didSet { if after != oldValue { clearComparison() } } }
    private(set) var comparison: SampleComparison?
    private(set) var comparisonError: String?

    init(source: SampleStoreSource) {
        self.source = source
    }

    var analysis: SampleAnalysis? {
        if case .loaded(let analysis) = load { analysis } else { nil }
    }

    var labels: [String] { analysis?.labels.map(\.label) ?? [] }

    func refresh() async {
        do {
            // A store read is SQLite on disk: off the main actor.
            let analysis = try await Task.detached { [source] in try source.analysis() }.value
            load = analysis.map(Load.loaded) ?? .empty
        } catch {
            load = .failed(error.localizedDescription)
        }
        // The two most-sampled labels to start with, as a person would pick
        // a baseline and a change; a label that left the store is dropped.
        let labels = self.labels
        let pair = [before, after]
        if before.map(labels.contains) != true { before = labels.first }
        if after.map(labels.contains) != true { after = labels.dropFirst().first }
        // A new pair is compared by the page's task for it; the same pair
        // is compared here, since the store may hold new samples.
        if [before, after] == pair { await compare() }
    }

    private func clearComparison() {
        comparison = nil
        comparisonError = nil
    }

    /// Compares `before` with `after`; nothing while either is unset or both
    /// are the same label.
    func compare() async {
        guard let before, let after, before != after else {
            comparison = nil
            return
        }
        do {
            let result = try await Task.detached { [source] in try source.compare(before, after) }.value
            // The choice may have moved on while the store was read.
            guard before == self.before, after == self.after else { return }
            comparison = result
            comparisonError = nil
        } catch {
            guard before == self.before, after == self.after else { return }
            comparison = nil
            comparisonError = error.localizedDescription
        }
    }
}
