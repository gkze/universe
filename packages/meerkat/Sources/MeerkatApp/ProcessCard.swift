import AppKit
import Charts
import MeerkatIPC
import MeerkatKit
import SwiftUI

/// Account names by uid, cached: the tables ask every second.
@MainActor
enum UserName {
    private static var cache: [UInt32: String] = [:]

    /// The uid itself when the account has no name.
    static func of(_ uid: UInt32) -> String {
        if let hit = cache[uid] { return hit }
        let name = getpwuid(uid).flatMap { String(validatingCString: $0.pointee.pw_name) } ?? "\(uid)"
        cache[uid] = name
        return name
    }
}

/// A process row's menu, wherever processes are listed.
struct ProcessMenu: View {
    let target: ProcessTarget
    @Binding var card: ProcessTarget?

    var body: some View {
        Button("Show Details") { card = target }
        Button("Show in Finder") { ProcessControl.reveal(target) }
            .disabled(target.path == nil)
    }
}

// MARK: - Card

/// Activity Monitor's process window, as a popover, plus what only Meerkat
/// knows: what the process keeps awake, the helpers it runs, the rules on
/// process events, and a rule made from it.
struct ProcessCard: View {
    let target: ProcessTarget
    let metrics: MetricsModel
    let app: AppState
    @State private var model: ProcessCardModel
    @State private var confirmingForceQuit = false
    /// Quit for a process that isn't an app, until confirmed.
    @State private var confirmingQuit = false
    /// Why the last Quit or Force Quit did nothing, until the next one.
    @State private var quitProblem: String?
    @Environment(\.dismiss) private var dismiss

    init(target: ProcessTarget, metrics: MetricsModel, app: AppState) {
        self.target = target
        self.metrics = metrics
        self.app = app
        // One-time seed: the card is recreated for another process.
        _model = State(initialValue: ProcessCardModel(target: target, client: app.daemon, back: app.back))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ProcessCardHeader(target: target)
            ProcessTiles(model: model)
            // The model follows the process again, and the tiles keep their
            // last values meanwhile.
            if let problem = model.problem { FeedFailureNote(reason: problem) }
            Text("What Meerkat sees")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            ProcessFacts(model: model, metrics: metrics, rules: app.rules)
            Divider()
            actions
            if let quitProblem {
                Label(quitProblem, systemImage: "exclamationmark.triangle")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
        }
        .padding(14)
        .frame(width: 380)
        .task { model.start() }
        .onDisappear { model.stop() }
        .confirmationDialog(
            "Force quit \(target.name)?", isPresented: $confirmingForceQuit, titleVisibility: .visible
        ) {
            Button("Force Quit", role: .destructive) { quit(force: true) }
        } message: {
            Text("Unsaved changes in it are lost.")
        }
        .confirmationDialog("Quit \(target.name)?", isPresented: $confirmingQuit, titleVisibility: .visible) {
            Button("Quit") { quit(force: false) }
        } message: {
            Text("It isn't an app, so it can't ask to save anything first.")
        }
    }

    /// An app is asked to quit at once, as the Dock asks it, and can ask to
    /// save; anything else is confirmed first, as Activity Monitor does.
    private func requestQuit() {
        if ProcessControl.isApp(target) { quit(force: false) } else { confirmingQuit = true }
    }

    private func quit(force: Bool) {
        quitProblem = ProcessControl.quit(target, force: force)
    }

    private var actions: some View {
        HStack(spacing: 8) {
            Button("Make a Rule…") {
                // The card closes and the window shows the sheet.
                dismiss()
                app.newRuleFor = target
            }
            .buttonStyle(.borderedProminent)
            .frame(maxWidth: .infinity)
            Button("Show in Finder") { ProcessControl.reveal(target) }
                .disabled(target.path == nil)
                .frame(maxWidth: .infinity)
            Menu("Quit") {
                Button("Force Quit…") { confirmingForceQuit = true }
            } primaryAction: {
                requestQuit()
            }
            // Signalling another user's process is refused (EPERM).
            .disabled(!model.running || !isOwn)
            .help(isOwn ? "Ask \(target.name) to quit" : "\(target.name) belongs to another user")
            .frame(maxWidth: .infinity)
        }
        .controlSize(.regular)
    }

    private var isOwn: Bool { target.uid == getuid() }
}

private struct ProcessCardHeader: View {
    let target: ProcessTarget

    var body: some View {
        HStack(spacing: 12) {
            ProcessIcon(pid: target.pid, name: target.name)
                .frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text(target.name).font(.headline).lineLimit(1)
                Text(subtitle).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                if let path = target.path {
                    Text(path)
                        .font(.system(.caption, design: .monospaced))
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .textSelection(.enabled)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    /// "pid 4123 · example · started 09:12, 6 hours ago"
    private var subtitle: String {
        let started = Date(epochMilliseconds: target.startedAt)
        let ago = started.formatted(.relative(presentation: .named))
        return [
            "pid \(target.pid)", UserName.of(target.uid),
            "started \(started.formatted(date: .omitted, time: .shortened)), \(ago)",
        ].joined(separator: " · ")
    }
}

/// Four live numbers with their last minute. Its own view, so a sample
/// redraws the tiles and not the facts below.
private struct ProcessTiles: View {
    let model: ProcessCardModel

    var body: some View {
        let p = model.latest
        let disk = p?.diskWriteMBps.map(RateUnit.scaled)
        Grid(horizontalSpacing: 8, verticalSpacing: 8) {
            let footprint = p?.footprintMB.map(MemorySize.parts(megabytes:))
            GridRow {
                ProcessTile(
                    label: "CPU", value: p.map { Format.number($0.cpuPct) }, unit: "% of a core",
                    series: model.cpu, tint: Theme.cpu)
                ProcessTile(
                    label: "Memory", value: footprint?.value, unit: footprint?.unit ?? "GB",
                    series: model.memory, tint: Theme.memory)
            }
            GridRow {
                ProcessTile(
                    label: "Energy", value: p?.energyWatts.map { Format.number($0, digits: 1) }, unit: "W",
                    series: model.energy, tint: Theme.power)
                ProcessTile(
                    label: "Disk", value: disk.map { Format.number($0.value, digits: 1) },
                    unit: disk.map { $0.unit + " written" } ?? "written",
                    series: model.disk, tint: Theme.disk)
            }
        }
    }
}

private struct ProcessTile: View {
    let label: String
    /// Nil until the first sample, or when this user cannot read the counter.
    let value: String?
    let unit: String
    let series: RollingSeries<Double>
    let tint: Color

    private var values: ClosedRange<Double> { StickyTop.range(of: series, headroom: 1.15) { $0 } }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                let number = RollingNumber(text: value ?? "–", style: .title3)
                number
                    .alignmentGuide(.firstTextBaseline) { _ in number.baseline }
                    .accessibilityRepresentation { Text(value ?? "–") }
                Text(unit).font(.caption).foregroundStyle(.secondary)
            }
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            SlidingPlot(step: series.points.last?.id ?? 0, capacity: series.capacity, values: values) {
                Chart(series.drawn) { point in
                    AreaMark(x: .value("Time", point.id), y: .value(label, point.value))
                        .foregroundStyle(tint.opacity(0.16))
                        .interpolationMethod(.monotone)
                    LineMark(x: .value("Time", point.id), y: .value(label, point.value))
                        .foregroundStyle(tint)
                        .interpolationMethod(.monotone)
                        .lineStyle(StrokeStyle(lineWidth: 1.4))
                }
                .chartXAxis(.hidden)
                .chartYAxis(.hidden)
                .chartLegend(.hidden)
                .chartXScale(domain: windowDomain(series))
                .chartYScale(domain: values)
            }
            .frame(height: 22)
            .accessibilityHidden(true)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.fill.quaternary, in: .rect(cornerRadius: 10))
        .accessibilityElement(children: .combine)
    }
}

/// Facts from what the daemon reports now. History (when it ran hot, what
/// it started earlier) needs an event history the app does not keep yet.
private struct ProcessFacts: View {
    let model: ProcessCardModel
    let metrics: MetricsModel
    let rules: RulesModel

    var body: some View {
        let pid = model.target.pid
        let held = (metrics.assertions?.assertions ?? []).filter { $0.pid == pid || $0.onBehalfOfPid == pid }
        let processRules = rules.rules.filter { $0.event?.hasPrefix("process.") == true }
        VStack(alignment: .leading, spacing: 10) {
            if !model.running {
                ProcessFact(
                    symbol: "xmark.circle", tint: Status.neutral.color, title: "Exited",
                    detail: "It is no longer running.")
            }
            if let first = held.first {
                ProcessFact(
                    symbol: "bolt.fill", tint: Theme.power, title: "Keeping the Mac awake",
                    detail: held.map(AssertionText.describe).joined(separator: "; "),
                    when: first.startedAt.map {
                        "since " + Date(epochMilliseconds: $0).formatted(date: .omitted, time: .shortened)
                    })
            }
            if !model.helpers.isEmpty {
                ProcessFact(
                    symbol: "arrow.triangle.branch", tint: Status.neutral.color,
                    title: model.helpers.count == 1 ? "Running 1 helper" : "Running \(model.helpers.count) helpers",
                    detail: model.helpers.prefix(4).joined(separator: ", ") + (model.helpers.count > 4 ? ", …" : ""))
            }
            if let breakdown = model.fdBreakdown {
                let parts = [
                    breakdown.vnode > 0 ? "\(breakdown.vnode) files" : nil,
                    breakdown.socket > 0 ? "\(breakdown.socket) sockets" : nil,
                    breakdown.pipe > 0 ? "\(breakdown.pipe) pipes" : nil,
                    breakdown.kqueue > 0 ? "\(breakdown.kqueue) kqueues" : nil,
                    breakdown.other > 0 ? "\(breakdown.other) other" : nil,
                ].compactMap { $0 }
                ProcessFact(
                    symbol: "doc.on.doc", tint: Theme.churn,
                    title: breakdown.total == 1
                        ? "1 open file descriptor" : "\(breakdown.total.formatted()) open file descriptors",
                    detail: parts.isEmpty ? "None open" : parts.joined(separator: ", "))
            } else if let openFiles = model.latest?.openFiles {
                ProcessFact(
                    symbol: "doc.on.doc", tint: Theme.churn,
                    title: openFiles == 1
                        ? "1 open file descriptor" : "\(openFiles.formatted()) open file descriptors",
                    detail: "Measured at last sample")
            }
            if processRules.isEmpty {
                ProcessFact(
                    symbol: "wand.and.rays", tint: Status.neutral.color, title: "No rule listens to process events",
                    detail: "Make one to get told, throttle it or record it")
            } else {
                ProcessFact(
                    symbol: "wand.and.rays", tint: Status.neutral.color,
                    title: processRules.count == 1
                        ? "1 rule listens to process events" : "\(processRules.count) rules listen to process events",
                    detail: processRules.map(\.file).joined(separator: ", "))
            }
        }
    }
}

private struct ProcessFact: View {
    let symbol: String
    let tint: Color
    let title: String
    let detail: String
    var when: String? = nil

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol)
                .foregroundStyle(tint)
                .frame(width: 16)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(title)
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength: 6)
            if let when {
                Text(when).font(.caption).foregroundStyle(.tertiary).lineLimit(1)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Actions

enum ProcessControl {
    /// The app bundle for an app's executable, the file otherwise.
    static func reveal(_ target: ProcessTarget) {
        guard let path = target.path else { return }
        if let range = path.range(of: ".app/Contents/MacOS/") {
            Finder.reveal(String(path[..<range.lowerBound]) + ".app")
        } else {
            Finder.reveal(path)
        }
    }

    static func isApp(_ target: ProcessTarget) -> Bool { ProcessQuit.isApp(target.pid) }

    /// What to tell the person after quitting, nil when there's nothing to
    /// say (`ProcessQuit`, which the CLI and MCP use too).
    static func quit(_ target: ProcessTarget, force: Bool) -> String? {
        ProcessQuit.problem(ProcessQuit.quit(target.identity, force: force), name: target.name)
    }
}
