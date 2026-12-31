import MeerkatStore
import SwiftUI

/// The sample store: what each label holds, two labels compared, and the
/// busiest processes across every sample, as `meerkat analyze`, `meerkat
/// compare` and `meerkat://analysis` report them.
struct SamplesPage: View {
    @Bindable var model: SamplesModel
    @State private var showingCapture = false

    var body: some View {
        VStack(spacing: 0) {
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
            Divider()
            Text(model.source.path)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .truncationMode(.middle)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
        }
        .sheet(isPresented: $showingCapture) { SampleCapture(model: model) }
        .toolbar {
            ToolbarItem {
                Button("Record or Inspect Samples", systemImage: "record.circle") { showingCapture = true }
                    .disabled(model.source.record == nil)
            }
            ToolbarItem {
                Picker("Section", selection: $model.section) {
                    ForEach(SamplesModel.Section.allCases) { Text($0.title).tag($0) }
                }
                .pickerStyle(.segmented)
                .fixedSize()
            }
            ToolbarItem {
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await model.refresh() } }
                    .keyboardShortcut("r")
                    .help("Read the sample store again")
            }
        }
        .task { await model.refresh() }
        .task(id: [model.before, model.after]) { await model.compare() }
    }

    @ViewBuilder private var content: some View {
        switch model.load {
        case .reading:
            ProgressView("Reading samples…")
        case .empty:
            ContentUnavailableView {
                Label("No Samples", systemImage: "chart.bar.doc.horizontal")
            } description: {
                Text(
                    "Rules record samples with (yield* Store).record, and `meerkat sample --label <name> --db <store>` writes them to a store of its own."
                )
            }
        case .failed(let message):
            ContentUnavailableView(
                "Couldn't Read the Sample Store", systemImage: "exclamationmark.triangle",
                description: Text(message))
        case .loaded(let analysis):
            switch model.section {
            case .labels: LabelsTable(labels: analysis.labels)
            case .compare: CompareView(model: model)
            case .processes: ProcessesTable(analysis: analysis)
            }
        }
    }
}

/// Each label's sample count and the spread of its machine-wide figures.
private struct LabelsTable: View {
    let labels: [LabelSummary]

    var body: some View {
        Table(labels) {
            TableColumn("Label", value: \.label)
            TableColumn("Samples") { Text($0.count.formatted()).monospacedDigit() }
                .width(min: 60, ideal: 70)
            TableColumn("CPU") { Text(spread($0.cpuUsagePct, unit: "%", digits: 1)).monospacedDigit() }
            TableColumn("Compressed") { Text(spread($0.compressedGB, unit: " GB", digits: 2)).monospacedDigit() }
            TableColumn("Swap") { Text(spread($0.swapGB, unit: " GB", digits: 2)).monospacedDigit() }
        }
    }
}

/// "12.5% (8.0–20.1)": the median, then the range; "–" when no sample has it.
private func spread(_ value: Spread?, unit: String, digits: Int) -> String {
    guard let value else { return "–" }
    let style = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(digits))
    let median = value.median.formatted(style) + unit
    guard value.min != value.max else { return median }
    return "\(median) (\(value.min.formatted(style))–\(value.max.formatted(style)))"
}

/// Two labels, the first the baseline: each metric's median and range on
/// both sides, the change, and whether this many samples can tell them
/// apart.
private struct CompareView: View {
    @Bindable var model: SamplesModel

    var body: some View {
        if model.labels.count < 2 {
            ContentUnavailableView(
                "One Label", systemImage: "square.split.2x1",
                description: Text(
                    "Comparing needs samples under two labels: record a baseline, then the change, each under a label of its own."
                ))
        } else {
            VStack(spacing: 0) {
                HStack(spacing: 16) {
                    Picker("Before", selection: $model.before) {
                        ForEach(model.labels, id: \.self) { Text($0).tag(String?.some($0)) }
                    }
                    Picker("After", selection: $model.after) {
                        ForEach(model.labels, id: \.self) { Text($0).tag(String?.some($0)) }
                    }
                }
                .fixedSize()
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(12)
                Divider()
                result.frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
    }

    @ViewBuilder private var result: some View {
        if model.before == model.after {
            ContentUnavailableView(
                "Same Label", systemImage: "square.split.2x1", description: Text("Choose two different labels."))
        } else if let message = model.comparisonError {
            ContentUnavailableView(
                "Couldn't Compare", systemImage: "exclamationmark.triangle", description: Text(message))
        } else if let comparison = model.comparison {
            ComparisonTable(comparison: comparison)
        } else {
            ProgressView()
        }
    }
}

private struct ComparisonTable: View {
    struct Row: Identifiable {
        let metric: SampleMetric
        let before: Spread?
        let after: Spread?
        let change: SampleComparison.Change?
        let overlapping: Bool
        let noisy: Bool
        let unchanged: Bool
        var id: String { metric.rawValue }
    }

    let comparison: SampleComparison

    private var rows: [Row] {
        guard comparison.labels.count == 2 else { return [] }
        let (first, second) = (comparison.labels[0].metrics, comparison.labels[1].metrics)
        return SampleMetric.allCases.map { metric in
            let key = metric.rawValue
            return Row(
                metric: metric, before: first[key], after: second[key], change: comparison.delta?[key],
                overlapping: comparison.overlapping.contains(key), noisy: comparison.noisy.contains(key),
                unchanged: comparison.unchanged.contains(key))
        }
    }

    var body: some View {
        Table(rows) {
            TableColumn("Metric") { Text($0.metric.title) }
            TableColumn(comparison.labels.first.map { "\($0.label) (\($0.count))" } ?? "Before") {
                Text(spread($0.before, unit: "", digits: 1)).monospacedDigit()
            }
            TableColumn(comparison.labels.last.map { "\($0.label) (\($0.count))" } ?? "After") {
                Text(spread($0.after, unit: "", digits: 1)).monospacedDigit()
            }
            TableColumn("Change") { row in
                Text(change(row.change)).monospacedDigit()
            }
            TableColumn("Verdict") { row in
                verdict(row)
            }
        }
    }

    private func change(_ change: SampleComparison.Change?) -> String {
        guard let change else { return "–" }
        let style = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(1)).sign(strategy: .always())
        let percent = change.percent.map { " (\($0.formatted(style))%)" } ?? ""
        return change.change.formatted(style) + percent
    }

    /// One value under both labels is no change, not a result; overlapping
    /// ranges can't be told apart at this many samples; a noisy metric needs
    /// more samples or a longer window.
    @ViewBuilder private func verdict(_ row: Row) -> some View {
        if row.change == nil {
            Text("–").foregroundStyle(.secondary)
        } else if row.unchanged {
            Label("No change", systemImage: "equal.circle").foregroundStyle(.secondary)
        } else if row.noisy {
            Label("Too noisy", systemImage: "waveform.path").foregroundStyle(.orange)
        } else if row.overlapping {
            Label("Ranges overlap", systemImage: "circle.lefthalf.filled").foregroundStyle(.secondary)
        } else {
            Label("Separable", systemImage: "checkmark.circle").foregroundStyle(.green)
        }
    }
}

extension SampleMetric {
    /// The metric as the Samples page names it, with its unit.
    var title: String {
        switch self {
        case .cpuUsage: "CPU (%)"
        case .churnEvents: "File changes"
        case .compressed: "Compressed (MB)"
        case .swap: "Swap (MB)"
        case .free: "Free (MB)"
        case .topCPU: "Busiest process (% of a core)"
        }
    }
}

/// Every process across the samples it appears in, busiest first, grouped
/// by name, as `meerkat analyze` reports them.
private struct ProcessesTable: View {
    let analysis: SampleAnalysis

    var body: some View {
        Table(analysis.processes) {
            TableColumn("Process", value: \.name)
            TableColumn("Mean CPU") { Text(percent($0.meanCPUPct)).monospacedDigit() }
                .width(min: 70, ideal: 80)
            TableColumn("Peak CPU") { Text(percent($0.peakCPUPct)).monospacedDigit() }
                .width(min: 70, ideal: 80)
            TableColumn("Seen") { Text("\($0.seen) of \(analysis.records)").monospacedDigit() }
                .width(min: 70, ideal: 90)
        }
    }

    private func percent(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(1))) + "%"
    }
}
