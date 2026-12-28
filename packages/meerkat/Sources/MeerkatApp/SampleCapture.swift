import Foundation
import MeerkatKit
import MeerkatStore
import SwiftUI

struct SampleCapture: View {
    let model: SamplesModel
    @Environment(\.dismiss) private var dismiss
    @State private var label = ""
    @State private var seconds = 10
    @State private var top = 10
    @State private var limit = SampleStore.defaultHistoryLimit
    @State private var churn = ""
    @State private var depth = 5
    @State private var systemOnly = false
    @State private var count = 1
    @State private var retain = 0
    @State private var operation: Task<Void, Never>?
    private var recording: Bool { operation != nil }
    @State private var result = ""
    @State private var confirm = false

    var body: some View {
        VStack {
            Form {
                HStack {
                    TextField("Label", text: $label)
                    Menu("Existing") {
                        ForEach(model.labels, id: \.self) { name in Button(name) { label = name } }
                    }.disabled(model.labels.isEmpty)
                }
                Stepper("Recent metrics: \(limit)", value: $limit, in: SampleStore.historyLimits)
                TextField("Optional file activity folder", text: $churn)
                if !churn.isEmpty { Stepper("Folder depth: \(depth)", value: $depth, in: 1...100) }
                Stepper("Window: \(seconds) s", value: $seconds, in: 1...300)
                Stepper("Top processes: \(top)", value: $top, in: 1...100)
                Toggle("System processes only", isOn: $systemOnly)
                Stepper("Measurements: \(count)", value: $count, in: 1...100)
                Stepper(
                    retain == 0 ? "Use store retention" : "Keep newest \(retain) for this label",
                    value: $retain, in: 0...1000)
            }.formStyle(.grouped).disabled(recording)
            ScrollView {
                Text(verbatim: result).textSelection(.enabled).font(.system(.caption, design: .monospaced))
                    .frame(maxWidth: .infinity, alignment: .leading)
            }.frame(height: 120)
            HStack {
                if recording {
                    Button("Cancel") { operation?.cancel() }
                } else {
                    Button("Close") { dismiss() }
                }
                Spacer()
                Button("Recent Metrics") { run(history: true) }.disabled(
                    !model.labels.contains(label) || recording)
                Button("Record") {
                    if retain > 0 { confirm = true } else { run(history: false) }
                }.disabled(recording || label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding().frame(width: 460, height: 590)
        .interactiveDismissDisabled(recording)
        .onDisappear { operation?.cancel() }
        .confirmationDialog(
            "Discard older samples under this label after each measurement?", isPresented: $confirm) {
            Button("Record and Trim", role: .destructive) { run(history: false) }
        }
    }

    private func run(history: Bool) {
        operation = Task {
            defer { operation = nil }
            do {
                if history, let read = model.source.history {
                    result = try await Task.detached { [label, limit] in
                        String(
                            decoding: try JSONEncoder.meerkat(pretty: true).encode(read(label, limit)), as: UTF8.self)
                    }.value
                } else if let record = model.source.record {
                    let options = SystemSampler.Options(
                        window: Double(seconds), top: top, systemOnly: systemOnly,
                        churnPath: churn.isEmpty ? nil : try absolutePath(churn, field: "folder"), churnDepth: depth)
                    for index in 1...count {
                        try Task.checkCancellation()
                        result = "Recording \(index) of \(count)…"
                        try await record(options, label, retain == 0 ? nil : retain)
                    }
                    result = "Recorded \(count) under \(label)."
                }
            } catch is CancellationError {
                result = "Cancelled. Completed measurements remain saved."
            } catch { result = String(describing: error) }
            if !history { await model.refresh() }
        }
    }
}
