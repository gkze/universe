import AppKit
import MeerkatKit
import SwiftUI

/// launchd's jobs: a scope (Third Party, macOS, All), an interactive summary
/// strip, the native table, and a native `.inspector` with the selected job's
/// state, definition, actionable logs, and responsive control grid.
/// The design is "Launch Jobs — v4 · Liquid Glass & HIG" in Paper.
struct LaunchJobsPage: View {
    @Bindable var model: LaunchJobsModel
    @State private var showInspector = true

    var body: some View {
        Group {
            if model.hasListing {
                VStack(spacing: 0) {
                    SummaryStrip(model: model)
                    Divider()
                    JobsTable(model: model)
                }
            } else {
                ProgressView("Reading launchd…").frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        }
        .inspector(isPresented: $showInspector) {
            SelectedJobPanel(model: model)
                .inspectorColumnWidth(min: 300, ideal: 340, max: 520)
        }
        .searchable(text: $model.search, placement: .toolbar, prompt: "Search jobs")
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker("Scope", selection: $model.scope) {
                    ForEach(LaunchJobQuery.Scope.allCases, id: \.self) { scope in
                        Text(scope.title).tag(scope)
                    }
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .help("Third-party jobs (yours, and what installed software added), macOS's own, or every job")
            }
            ToolbarItemGroup {
                Menu("Filter", systemImage: filterSymbol) {
                    Picker("Domain", selection: $model.domain) {
                        Text("All Domains").tag(LaunchDomain.Kind?.none)
                        ForEach(LaunchDomain.Kind.allCases, id: \.self) { kind in
                            Text(kind.title).tag(LaunchDomain.Kind?.some(kind))
                        }
                    }
                    .pickerStyle(.inline)
                    Divider()
                    Toggle("Loaded Only", isOn: $model.loadedOnly)
                    if model.quickFilter != nil {
                        Divider()
                        Button("Clear Status Filter") { model.quickFilter = nil }
                    }
                }
                .help("Show one domain's jobs, or only the jobs launchd holds now")
                Button("Refresh", systemImage: "arrow.clockwise") { Task { await model.refresh() } }
                    .keyboardShortcut("r")
                    .help("Read launchd again")
            }
            ToolbarItem(placement: .primaryAction) {
                Button("Toggle Inspector", systemImage: "sidebar.right") { showInspector.toggle() }
                    .keyboardShortcut("i", modifiers: [.command, .option])
                    .help(showInspector ? "Hide job inspector" : "Show job inspector")
            }
        }
        .task { await model.watch() }
        .task(id: model.selection) { await model.loadPlist() }
        .onChange(of: model.selection) { _, newValue in
            if newValue != nil, !showInspector { showInspector = true }
        }
        .alert(
            model.pendingConfirmation.map { "\($0.operation.title) \($0.id.label.rawValue)?" } ?? "",
            isPresented: Binding(
                get: { model.pendingConfirmation != nil }, set: { if !$0 { model.pendingConfirmation = nil } }),
            presenting: model.pendingConfirmation
        ) { pending in
            if let instead = pending.instead {
                Button("\(instead.title) Instead") {
                    model.pendingConfirmation = nil
                    Task { await model.perform(instead, on: pending.id) }
                }
                .keyboardShortcut(.defaultAction)
            }
            Button(pending.instead != nil ? "\(pending.operation.title) Anyway" : pending.operation.title, role: .destructive) {
                model.pendingConfirmation = nil
                Task { await model.perform(pending.operation, on: pending.id) }
            }
            Button("Cancel", role: .cancel) { model.pendingConfirmation = nil }
        } message: { pending in
            Text(pending.insteadNote.map { "Its process gets SIGTERM, but \($0)." } ?? pending.operation.consequence)
        }
        .focusedSceneValue(\.detailsPanel, $showInspector)
    }

    /// Filled while a filter hides jobs.
    private var filterSymbol: String {
        model.domain != nil || model.loadedOnly || model.quickFilter != nil
            ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle"
    }
}

/// The selected job's details: its own view, so the job and its plist are
/// read here and not by the page.
private struct SelectedJobPanel: View {
    let model: LaunchJobsModel

    var body: some View {
        if let job = model.selectedJob {
            JobDetail(job: job, plist: model.plist, model: model)
        } else {
            ContentUnavailableView(
                "No Job Selected", systemImage: "gearshape.2",
                description: Text("Select a launchd job to inspect its state, plist, logs, and controls."))
        }
    }
}

/// Interactive status filter pills over the current scope, plus notes and freshness.
private struct SummaryStrip: View {
    @Bindable var model: LaunchJobsModel
    @State private var showNotes = false

    var body: some View {
        let counts = model.counts
        let total = model.list?.jobs.count ?? 0
        let notes = model.list?.problems ?? []
        HStack(spacing: 8) {
            Text("\(figure(counts.jobs)) of \(total.formatted()) jobs")
                .padding(.trailing, 4)
            filterPill(counts.loaded, label: "loaded", filter: .loaded, tint: .primary)
            filterPill(counts.running, label: "running", filter: .running, tint: .green, dot: true)
            filterPill(counts.disabled, label: "disabled", filter: .disabled, tint: counts.disabled > 0 ? .orange : .secondary)
            filterPill(counts.failed, label: "exited with an error", filter: .failed, tint: counts.failed > 0 ? .red : .secondary)
            Spacer()
            if !notes.isEmpty {
                Button(notes.count == 1 ? "1 note" : "\(notes.count) notes") { showNotes = true }
                    .buttonStyle(.link)
                    .fixedSize()
                    .help("What the listing could not read or list")
                    .popover(isPresented: $showNotes) { NotesList(notes: notes) }
            }
            Group {
                if let readAt = model.readAt {
                    Text("Updated \(readAt, style: .relative) ago")
                }
            }
            .foregroundStyle(.tertiary)
            .monospacedDigit()
            .fixedSize()
            .frame(minWidth: 160, alignment: .trailing)
            .layoutPriority(1)
        }
        .lineLimit(1)
        .font(.callout)
        .foregroundStyle(.secondary)
        .padding(.horizontal, 16)
        .frame(height: 36)
    }

    private func filterPill(
        _ value: Int, label: String, filter: LaunchJobsModel.QuickFilter, tint: Color, dot: Bool = false
    ) -> some View {
        let active = model.quickFilter == filter
        return Button {
            model.quickFilter = active ? nil : filter
        } label: {
            HStack(spacing: 5) {
                if dot {
                    Circle().fill(tint).frame(width: 6, height: 6).accessibilityHidden(true)
                }
                Text("\(value.formatted())").fontWeight(.semibold).monospacedDigit()
                Text(label)
            }
            .font(.caption)
            .foregroundStyle(active ? .white : tint)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(
                active ? tint.opacity(0.85) : tint.opacity(0.12),
                in: Capsule()
            )
            .overlay(
                Capsule().strokeBorder(tint.opacity(active ? 0.9 : 0.25), lineWidth: 0.75)
            )
        }
        .buttonStyle(.plain)
        .help(active ? "Clear \(label) filter" : "Show only \(label) jobs")
    }

    private func figure(_ value: Int, tint: Color? = nil) -> Text {
        Text(value.formatted())
            .fontWeight(.semibold)
            .foregroundStyle(tint ?? .primary)
            .monospacedDigit()
    }
}

/// The table, and what it says when it has no rows. Its own view, so a
/// change to the plist or the details panel does not reach it.
private struct JobsTable: View {
    @Bindable var model: LaunchJobsModel

    var body: some View {
        JobsTableView(
            rows: model.rows, selection: $model.selection, sort: model.sort, ascending: model.ascending,
            sortChanged: { model.sort(by: $0, ascending: $1) },
            operations: { id in
                model.job(id).flatMap { try? LaunchJobsModel.operations(for: $0).get().allowed } ?? []
            },
            busy: model.changing != nil,
            act: { model.request($1, on: $0) }
        )
        .overlay {
            if model.rows.isEmpty {
                if model.isSearching {
                    ContentUnavailableView.search(text: model.search)
                } else if model.isFiltered {
                    ContentUnavailableView(
                        "No Matching Jobs", systemImage: "line.3.horizontal.decrease.circle",
                        description: Text("No job in this scope passes the filters."))
                } else {
                    ContentUnavailableView("No Jobs", systemImage: "gearshape.2")
                }
            }
        }
    }
}

/// The selected job: who it belongs to, each state axis, and what its plist
/// defines.
private struct JobDetail: View {
    let job: LaunchJob
    let plist: LaunchJobsModel.PlistText?
    /// Read only by `JobActions`, so a change in progress redraws its
    /// buttons and not the whole panel.
    let model: LaunchJobsModel
    @State private var showXML = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(job.id.label.rawValue)
                        .font(.headline.monospaced())
                        .textSelection(.enabled)
                    Text("\(job.origin.title) · \(job.id.domain.target)")
                        .foregroundStyle(.secondary)
                }
                JobActions(model: model, job: job)
                section("State") {
                    Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                        row("Loaded") {
                            switch job.loaded {
                            case .loaded: StatusDot(text: "In \(job.id.domain.target)", color: .blue)
                            case .notLoaded: Text("No")
                            case .unknown: Text("Unknown")
                            }
                        }
                        row("Running") { Text(job.loaded.pid.map { "PID \($0)" } ?? "No") }
                        if let lastExit = job.loaded.lastExitText {
                            row("Last exit") {
                                Text(job.loaded.lastExitDetail ?? lastExit)
                                    .foregroundStyle(job.lastExitFailed ? .red : .primary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        row("Enabled") { Text(enabledText) }
                        if job.loginItem != .notApplicable {
                            row("Login Items") {
                                HStack(spacing: 8) {
                                    StatusDot(text: job.loginItem.title, color: job.loginItem.dot)
                                    if job.loginItem == .requiresApproval,
                                        let url = URL(string: "x-apple.systempreferences:com.apple.LoginItems-Settings.extension")
                                    {
                                        Button("Open Settings") { NSWorkspace.shared.open(url) }
                                            .buttonStyle(.link)
                                            .font(.caption)
                                    }
                                }
                            }
                        }
                    }
                }
                if let definition = job.definition {
                    definitionSection(definition)
                } else {
                    Text("No plist in the launchd folders: an app loaded this job, or it is an XPC service.")
                        .foregroundStyle(.secondary)
                }
            }
            .font(.callout)
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // A new selection starts with its XML closed.
        .onChange(of: job.id) { showXML = false }
    }

    private func definitionSection(_ definition: LaunchDefinition) -> some View {
        section("Definition") {
            VStack(alignment: .leading, spacing: 4) {
                Text("Program").foregroundStyle(.secondary)
                Text(definition.program ?? "None")
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                if let arguments = definition.arguments, !arguments.isEmpty {
                    Text(arguments.joined(separator: " "))
                        .font(.callout.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
            }
            Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 12, verticalSpacing: 6) {
                row("Starts") { Text(definition.starts.summary) }
                if let output = definition.standardOut {
                    row("Output") { LogPathView(path: output) }
                }
                if let errors = definition.standardError, errors != definition.standardOut {
                    row("Errors") { LogPathView(path: errors) }
                }
            }
            VStack(alignment: .leading, spacing: 4) {
                Text("File").foregroundStyle(.secondary)
                Text(definition.path)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
                if definition.format == .binary {
                    Text("A binary plist; Show XML decodes it.").foregroundStyle(.secondary)
                }
                if definition.nameMismatch {
                    Label("The file's name is not its Label; launchd goes by Label.", systemImage: "info.circle")
                        .foregroundStyle(.secondary)
                }
                HStack(spacing: 14) {
                    Button("Show in Finder") { Finder.reveal(definition.path) }
                    Button("Open Plist") { Finder.open(URL(filePath: definition.path)) }
                    Button(showXML ? "Hide XML" : "Show XML") { showXML.toggle() }
                }
                .buttonStyle(.link)
                .padding(.top, 2)
            }
            if showXML { xml }
        }
    }

    @ViewBuilder
    private var xml: some View {
        switch plist {
        case .text(let text):
            Text(text)
                .font(.system(.caption, design: .monospaced))
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 6))
        case .unreadable(let reason):
            Text("The plist could not be read: \(reason)").foregroundStyle(.secondary)
        case nil:
            ProgressView().controlSize(.small)
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
            content()
        }
    }

    private func row<Value: View>(_ label: String, @ViewBuilder value: () -> Value) -> some View {
        GridRow {
            Text(label)
                .foregroundStyle(.secondary)
                .frame(minWidth: 80, alignment: .leading)
            value()
        }
    }

    private var enabledText: String {
        switch job.disablement {
        case .enabled: "Yes · no override"
        case .enabledByOverride(let plistSaysDisabled):
            plistSaysDisabled ? "Yes · launchctl enable, over the plist's Disabled" : "Yes · launchctl enable"
        case .disabledByOverride: "No · launchctl disable"
        case .disabledByPlist: "No · the plist's Disabled key"
        case .unknown: "Unknown"
        }
    }
}

/// A small colored dot before a value, as the table draws status.
private struct StatusDot: View {
    let text: String
    let color: Color

    var body: some View {
        HStack(spacing: 6) {
            Circle().fill(color).frame(width: 7, height: 7).accessibilityHidden(true)
            Text(text)
        }
    }
}

/// What the listing could not read or list: plists that are not jobs, a
/// domain launchctl would not report. One text, so it selects and copies
/// as one.
private struct NotesList: View {
    let notes: [String]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text("Not Listed").font(.headline)
                Text(notes.joined(separator: "\n"))
                    .font(.callout)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(14)
        }
        .frame(width: 440)
        .frame(maxHeight: 320)
    }
}

extension LaunchJob {
    fileprivate var lastExitFailed: Bool {
        if case .loaded(_, let lastExit?) = loaded { lastExit.isFailure } else { false }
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

    /// What the memory manager's reasons mean, for the details panel; nil
    /// when the word says it all.
    var lastExitDetail: String? {
        guard case .loaded(_, let lastExit?) = self else { return nil }
        switch lastExit {
        case .jetsam: return "Jetsam · macOS ended it to free memory"
        case .idleExit: return "Idle · it exited while idle so macOS could reclaim memory"
        case .reason(let reason): return "(\(reason)) · a reason launchd gives that Meerkat doesn't know"
        case .status, .signal: return nil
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

    fileprivate var dot: Color {
        switch self {
        case .allowed: .green
        case .requiresApproval: .orange
        case .notRegistered, .notListed, .notApplicable: .gray
        }
    }
}

extension LaunchDomain.Kind {
    /// The filter menu's word for a domain.
    var title: String {
        switch self {
        case .gui: "GUI"
        case .user: "User"
        case .system: "System"
        }
    }
}

/// Actionable log file path: reveals, opens, or tails the last 50 lines inline.
private struct LogPathView: View {
    let path: String
    @State private var tailText: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(path).font(.callout.monospaced()).textSelection(.enabled)
            HStack(spacing: 12) {
                Button("Open") { Finder.open(URL(filePath: path)) }
                Button(tailText == nil ? "Tail 50 lines" : "Hide Tail") {
                    if tailText != nil {
                        tailText = nil
                    } else {
                        tailText = Self.readTail(path: path, lines: 50)
                    }
                }
            }
            .buttonStyle(.link)
            .font(.caption)
            if let tailText {
                Text(tailText)
                    .font(.system(.caption2, design: .monospaced))
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(8)
                    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 6))
            }
        }
    }

    private static func readTail(path: String, lines: Int) -> String {
        let expanded = (path as NSString).expandingTildeInPath
        guard let content = try? String(contentsOfFile: expanded, encoding: .utf8) else {
            return "(log file not readable or does not exist yet)"
        }
        let all = content.split(separator: "\n", omittingEmptySubsequences: false)
        return all.suffix(lines).joined(separator: "\n")
    }
}

/// What the selected job can be changed by: responsive 1×4 / 2×2 equal-width
/// grid with semantic HIG roles, or a direct Settings button for Meerkat's own job.
private struct JobActions: View {
    let model: LaunchJobsModel
    let job: LaunchJob
    @Environment(\.openSettings) private var openSettings

    var body: some View {
        switch LaunchJobsModel.operations(for: job) {
        case .failure(let refusal):
            VStack(alignment: .leading, spacing: 10) {
                Label(Self.reason(refusal), systemImage: "lock")
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if case .meerkatsOwn = refusal {
                    Button("Open Settings › General", systemImage: "gearshape") {
                        openSettings()
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .frame(maxWidth: .infinity)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.quaternary.opacity(0.45), in: .rect(cornerRadius: 10))
        case .success(let offer):
            let operations = offer.allowed
            VStack(alignment: .leading, spacing: 8) {
                if !operations.isEmpty {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 8) {
                            ForEach(operations, id: \.self) { operation in
                                actionButton(operation)
                            }
                        }
                        LazyVGrid(
                            columns: [GridItem(.flexible(), spacing: 8), GridItem(.flexible(), spacing: 8)],
                            spacing: 8
                        ) {
                            ForEach(operations, id: \.self) { operation in
                                actionButton(operation)
                            }
                        }
                    }
                    .controlSize(.small)
                    .disabled(model.changing != nil)
                }
                if let held = offer.loadHeld {
                    Label(Self.reason(held), systemImage: "info.circle")
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if model.changing == job.id {
                    ProgressView().controlSize(.small)
                } else if let message = model.changeMessage, message.id == job.id {
                    Text(message.text)
                        .foregroundStyle(message.isError ? .red : .secondary)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
        }
    }

    @ViewBuilder
    private func actionButton(_ operation: LaunchJobControl.Operation) -> some View {
        let button = Button(role: operation.isDestructive ? .destructive : nil) {
            model.request(operation, on: job.id)
        } label: {
            Label(operation.title, systemImage: operation.symbol)
                .frame(maxWidth: .infinity)
        }
        .help(operation.consequence)

        if operation.isPositive {
            button.buttonStyle(.borderedProminent)
        } else if operation == .disable {
            button.buttonStyle(.bordered).tint(.orange)
        } else {
            button.buttonStyle(.bordered)
        }
    }

    static func reason(_ refusal: LaunchJobControl.Refusal) -> String {
        switch refusal {
        case .meerkatsOwn: "Meerkat's own LaunchAgent is managed through SMAppService so it stays paired with this app."
        case .macOSs: "macOS's own job: Meerkat shows it but doesn't change it."
        case .needsRoot: "In the system domain, which only root can change."
        case .stateUnknown: "launchd's state for this job couldn't be read."
        case .disabled: "Disabled, so launchd won't load it: enable it first."
        case .noPlist: "No plist in the launchd folders, so there is none to load."
        default: "\(refusal)"
        }
    }
}

extension LaunchJobControl.Operation {
    var isPositive: Bool { self == .start || self == .load || self == .enable }
    var isDestructive: Bool { self == .stop || self == .unload }
    var symbol: String {
        switch self {
        case .load: "arrow.up.circle"
        case .unload: "arrow.down.circle"
        case .enable: "checkmark.circle"
        case .disable: "nosign"
        case .start: "play.fill"
        case .restart: "arrow.clockwise"
        case .stop: "stop.fill"
        }
    }

    /// The context menu's item: "Stop Job".
    var menuTitle: String { "\(title) Job" }

    /// What it does, for its help tag and its confirmation.
    var consequence: String {
        switch self {
        case .load: "launchd loads its plist and runs it as the plist says."
        case .unload: "launchd removes it and stops its process. Its plist stays; Load brings it back."
        case .enable: "launchd may load it again; the plist isn't changed."
        case .disable: "launchd won't load it until it's enabled; a loaded job keeps running until unloaded."
        case .start: "launchd runs it now."
        case .restart: "Its process is ended without a chance to save, and launchd runs it again."
        case .stop: "Its process gets SIGTERM. If it is KeepAlive, launchd runs it again."
        }
    }

    /// Ending a process asks first, as quitting one does.
    var asks: Bool { self == .unload || self == .restart || self == .stop }
}
