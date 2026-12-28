import AppKit
import MeerkatIPC
import MeerkatKit
import SwiftUI

extension SurfaceCapability.Page {
    var destination: Destination? {
        switch self {
        case .overview: .overview
        case .explorer: .explorer
        case .rules: .rules
        case .effects: .effects
        case .jobs: .launchJobs
        case .samples: .samples
        case .health: .health
        case .developer, .settings: nil
        }
    }
}

struct DeveloperSettings: View {
    let app: AppState
    private var daemon: any DaemonConnection { app.daemon }
    @Environment(\.openWindow) private var openWindow
    @Environment(\.dismiss) private var dismiss
    private enum Section: String, CaseIterable {
        case configuration = "Configuration"
        case schema = "Configuration Schema"
        case types = "Rule API"
        case skills = "Agent Skills"
        case capabilities = "Capabilities"
    }
    @State private var section = Section.configuration
    @State private var status: DaemonStatus?
    @State private var draft = ""
    @State private var message = ""
    @State private var rotating = false
    @State private var busy = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Picker("Show", selection: $section) {
                ForEach(Section.allCases, id: \.self) { Text($0.rawValue).tag($0) }
            }
            switch section {
            case .configuration:
                if let status {
                    Text(status.configuration.file).textSelection(.enabled)
                    Text(status.mcpHTTP.problem ?? status.mcpHTTP.url ?? "HTTP listener off")
                    if let problem = status.configuration.problem { Text(problem).foregroundStyle(.orange) }
                    HStack {
                        Button("Copy HTTP Token") { access(rotate: false) }
                        Button("Rotate Token…") { rotating = true }
                    }.disabled(busy || !(daemon is DaemonClient))
                }
                Text("Effective settings. Saving to meerkat.json changes live policy and retention.")
                    .font(.caption)
                TextEditor(text: $draft).font(.system(.body, design: .monospaced))
                    .onChange(of: draft) { message = "" }
                HStack {
                    Button("Validate") {
                        do {
                            try MeerkatConfiguration.validateDraft(Data(draft.utf8))
                            message = "Valid configuration"
                        } catch { message = String(describing: error) }
                    }
                    Button("Reload") { Task { await refresh() } }
                    if let status, daemon is DaemonClient {
                        Button("Save As…") { saveDraft(status.configuration.file) }
                        Button("Open Folder") { Finder.open(URL(fileURLWithPath: status.rulesDirectory)) }
                    }
                }
            case .schema: document(MeerkatConfiguration.jsonSchema())
            case .types: document(TypeScriptDeclarations.render())
            case .capabilities:
                List(SurfaceCapability.all, id: \.operation) { item in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.operation).bold()
                        if let destination = item.gui.destination {
                            Button(item.gui.rawValue) {
                                app.destination = destination
                                openWindow(id: "main")
                                dismiss()
                            }.buttonStyle(.link)
                        } else {
                            Text(item.gui.rawValue).foregroundStyle(.secondary)
                        }
                        if !item.cli.isEmpty { Text(item.cli.map { "meerkat " + $0 }.joined(separator: ", ")) }
                        if !item.mcp.isEmpty {
                            Text((item.optIn.isEmpty ? "MCP " : "MCP (opt-in) ") + item.mcp.joined(separator: ", "))
                        }
                        if !item.note.isEmpty { Text(item.note).font(.caption) }
                    }.textSelection(.enabled).padding(.vertical, 4)
                }
            case .skills:
                document(AgentSkill.all.map(\.document).joined(separator: "\n\n"))
                Button("Install Skills…") {
                    let panel = NSOpenPanel()
                    panel.canChooseDirectories = true
                    panel.canChooseFiles = false
                    guard panel.runModal() == .OK, let folder = panel.url else { return }
                    do {
                        let files = try AgentSkill.install(AgentSkill.all, into: folder, force: false)
                        message = "Installed \(files.count) skills in \(folder.path)"
                    } catch { message = String(describing: error) }
                }.disabled(!(daemon is DaemonClient))
            }
            if !message.isEmpty { Text(message).font(.caption).textSelection(.enabled).lineLimit(4) }
        }
        .padding().frame(height: 450)
        .task { await refresh() }
        .confirmationDialog(
            "Disconnect all HTTP clients and replace the token?", isPresented: $rotating) {
            Button("Rotate Token", role: .destructive) { access(rotate: true) }
        }
    }

    private func document(_ text: String) -> some View {
        ScrollView {
            Text(verbatim: text).font(.system(.caption, design: .monospaced))
                .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func refresh() async {
        do {
            let current = try await daemon.status()
            status = current
            draft = String(
                decoding: try JSONEncoder.meerkat(pretty: true).encode(current.configuration.effective),
                as: UTF8.self)
            message = ""
        } catch { message = String(describing: error) }
    }

    private func saveDraft(_ path: String) {
        do {
            let data = Data(draft.utf8)
            try MeerkatConfiguration.validateDraft(data)
            let panel = NSSavePanel()
            let file = URL(fileURLWithPath: path)
            panel.directoryURL = file.deletingLastPathComponent()
            panel.nameFieldStringValue = file.lastPathComponent
            panel.message = "Saving to the live configuration changes which actions MCP clients may perform and how long samples are kept."
            guard panel.runModal() == .OK, let destination = panel.url else { return }
            if (try? FileManager.default.destinationOfSymbolicLink(atPath: destination.path)) != nil {
                message = "Choose the destination file directly to preserve its symbolic link."
                return
            }
            try data.write(to: destination, options: .atomic)
            message = "Saved. Reload to check the daemon’s effective settings."
        } catch { message = String(describing: error) }
    }

    private func access(rotate: Bool) {
        busy = true
        Task {
            defer { busy = false }
            do {
                let result = try await daemon.mcpHTTP(rotateToken: rotate)
                if rotate {
                    message = "Token rotated. Copy the new token to reconnect clients."
                } else {
                    let board = NSPasteboard.general
                    board.prepareForNewContents(with: .currentHostOnly)
                    let item = NSPasteboardItem()
                    item.setData(Data(), forType: .init("org.nspasteboard.ConcealedType"))
                    item.setData(Data(), forType: .init("org.nspasteboard.TransientType"))
                    guard item.setString(result.token, forType: .string), board.writeObjects([item]) else {
                        message = "Could not copy token"
                        return
                    }
                    message = "Token copied for 30 seconds on this Mac"
                    let generation = board.changeCount
                    Task { @MainActor in
                        try? await Task.sleep(for: .seconds(30))
                        if board.changeCount == generation { board.clearContents() }
                    }
                }
            } catch { message = String(describing: error) }
        }
    }
}
