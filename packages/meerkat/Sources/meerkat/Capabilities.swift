import ArgumentParser
import MeerkatIPC
import MeerkatStore

struct Capabilities: ParsableCommand, JSONOutput {
    static let configuration = CommandConfiguration(
        abstract: "List operations across the CLI, MCP and app.")
    @Flag(name: .shortAndLong, help: "Print JSON.") var json = false

    func run() throws {
        if json {
            try printJSON(SurfaceCapability.all)
        } else {
            print(SurfaceCapability.markdown, terminator: "")
        }
    }
}

struct History: ParsableCommand, AlwaysJSONOutput {
    static let configuration = CommandConfiguration(
        abstract: "Read recent metrics for a label, newest first.")
    @Argument var label: String
    @Argument(help: storeHelp) var db: String?
    @Option(name: .shortAndLong) var limit = SampleStore.defaultHistoryLimit

    func run() throws {
        guard SampleStore.historyLimits.contains(limit) else {
            throw ValidationError("Use a limit between 1 and 1000.")
        }
        try printJSON(openExistingStore(storePath(db)).history(label: label, limit: limit))
    }
}
