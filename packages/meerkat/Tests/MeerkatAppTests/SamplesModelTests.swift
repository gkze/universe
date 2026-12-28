import Foundation
import MeerkatKit
import MeerkatStore
import Synchronization
import Testing

@testable import MeerkatApp

/// The Samples page's state over sample data's made-up store, and over a
/// store that isn't there.
@MainActor
struct SamplesModelTests {
    @Test func recordingUsesChosenStoreAndRetention() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        let source = SampleStoreSource.store(at: root.appendingPathComponent("samples.db"),
            configuration: root.appendingPathComponent("meerkat.json"))
        let record = try #require(source.record)
        let history = try #require(source.history)
        #expect(try history("probe", 1).isEmpty)
        #expect(!FileManager.default.fileExists(atPath: source.path))
        try await record(.init(window: 0.1, top: 1), "probe", nil)
        try await record(.init(window: 0.1, top: 1), "probe", 1)
        #expect(try history("probe", 2).count == 1)
        #expect(SampleData.samples.record == nil)
    }

    /// The two most-sampled labels are picked to start with, the first as
    /// the baseline; the page's task for the new pair compares them.
    @Test func aReadPicksTwoLabelsAndComparesThem() async throws {
        let model = SamplesModel(source: SampleData.samples)
        #expect(model.load == .reading)
        await model.refresh()
        let analysis = try #require(model.analysis)
        #expect(analysis.records == 22 && analysis.processes.first?.name == "mds_stores")
        #expect(model.before == "baseline" && model.after == "indexing-off")
        await model.compare()
        let comparison = try #require(model.comparison)
        #expect(comparison.labels.map(\.label) == ["baseline", "indexing-off"])
        #expect((comparison.delta?[SampleMetric.cpuUsage.rawValue]?.change ?? 0) < 0)
    }

    /// Changing a side drops the last comparison until the new one is read;
    /// the same label on both sides compares nothing.
    @Test func theSameLabelTwiceComparesNothing() async {
        let model = SamplesModel(source: SampleData.samples)
        await model.refresh()
        await model.compare()
        model.after = "baseline"
        #expect(model.comparison == nil)
        await model.compare()
        #expect(model.comparison == nil)
        model.after = "indexing-off"
        await model.compare()
        #expect(model.comparison?.labels.count == 2)
    }

    /// A failed comparison's error belongs to its pair: a new choice clears
    /// it, and a refresh of the same pair compares again, so new samples
    /// (or a store that reads again) show.
    @Test func aComparisonErrorIsClearedByANewChoice() async throws {
        let failing = Mutex(false)
        let sample = SampleData.samples
        let source = SampleStoreSource(
            path: sample.path, analysis: sample.analysis,
            compare: { before, after in
                if failing.withLock({ $0 }) { throw CocoaError(.fileReadCorruptFile) }
                return try sample.compare(before, after)
            })
        let model = SamplesModel(source: source)
        await model.refresh()
        failing.withLock { $0 = true }
        await model.compare()
        #expect(model.comparisonError != nil && model.comparison == nil)
        model.after = "baseline"
        #expect(model.comparisonError == nil)
        model.after = "indexing-off"
        failing.withLock { $0 = false }
        await model.refresh()
        #expect(model.comparisonError == nil && model.comparison?.labels.count == 2)
    }

    /// No store yet is its own state, not an error, and nothing is created.
    @Test func aMissingStoreIsEmpty() async {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("meerkat-none-\(UUID().uuidString).db")
        let model = SamplesModel(source: .store(at: url))
        await model.refresh()
        #expect(model.load == .empty && model.before == nil && model.comparison == nil)
        #expect(!FileManager.default.fileExists(atPath: url.path))
    }
}
