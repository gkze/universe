import Foundation

/// Static availability. The live MCP listing additionally applies the user's policy.
public struct SurfaceCapability: Encodable, Sendable {
    public enum Page: String, Encodable, Sendable, CaseIterable {
        case overview = "Overview"
        case explorer = "Event Explorer"
        case samples = "Samples"
        case health = "Daemon Health"
        case rules = "Rules"
        case effects = "Effects"
        case jobs = "Launch Jobs"
        case settings = "Settings"
        case developer = "Settings › Developer"
    }

    public let operation: String
    public let cli: [String]
    public let mcp: [String]
    public let gui: Page
    public let note: String
    public let optIn: [MeerkatConfiguration.MCP.Action]

    private init(
        _ operation: String, _ cli: [String], _ mcp: [String], _ gui: Page, _ note: String = "") {
        self.operation = operation
        self.cli = cli
        self.mcp = mcp
        self.gui = gui
        self.note = note
        optIn = MeerkatConfiguration.MCP.Action.allCases.filter { mcp.contains($0.rawValue) }
    }

    public static let all: [Self] = [
        .init(
            "Discover capabilities", ["capabilities"], ["meerkat://capabilities", "resource_read"],
            .developer),
        .init("Inspect daemon", ["status"], ["meerkat://status"], .health),
        .init(
            "Inspect event kinds", ["events list"], ["meerkat://catalog", "meerkat://catalog/{kind}"],
            .explorer),
        .init(
            "Watch events", ["events watch"], ["events_sample"], .explorer,
            "MCP windows are bounded and policy filtered."),
        .init("Measure system", ["sample"], ["system_sample"], .overview),
        .init(
            "Record samples", ["sample"], ["samples_record"], .samples,
            "MCP uses the daemon store and its retention policy. Custom paths stay local."),
        .init("Analyze history", ["analyze"], ["meerkat://analysis", "meerkat://samples"], .samples),
        .init("Read recent metrics", ["history"], ["meerkat://samples/{label}{?limit}"], .samples),
        .init(
            "Compare labels", ["compare"], ["samples_compare"], .samples, "MCP compares bounded windows."),
        .init("Inspect effects", ["effects"], ["meerkat://effects"], .effects),
        .init("Inspect declarations", ["types"], ["meerkat://types"], .developer),
        .init("Inspect rules", ["rules list"], ["meerkat://rules"], .rules),
        .init("Read logs", ["rules logs"], ["meerkat://rules/{rule}/logs{?limit}"], .rules),
        .init(
            "Create rule", ["rules new"], ["rules_template"], .rules,
            "MCP returns source without installing code."),
        .init("Check rule", ["rules check"], ["rules_check"], .rules),
        .init(
            "Lint rule", ["rules lint"], ["rules_lint"], .rules, "MCP checks supplied text in isolation."),
        .init("Format rule", ["rules fmt"], ["rules_format"], .rules, "MCP returns a preview."),
        .init("Try rule", ["rules dry-run"], ["rules_dry_run"], .rules, "MCP runs saved rules only."),
        .init("Reload rules", ["rules reload"], ["rules_reload"], .rules),
        .init("Toggle rule", ["rules enable", "rules disable"], ["rules_set_enabled"], .rules),
        .init("Inspect configuration", ["config show"], ["meerkat://config"], .developer),
        .init("Validate configuration", ["config check"], ["config_check"], .developer),
        .init("Read configuration schema", ["config schema"], ["meerkat://config/schema"], .developer),
        .init(
            "Inspect jobs", ["jobs list", "jobs show"],
            [
                "meerkat://jobs", "meerkat://jobs{?scope,domain,loaded,search,sort,reverse}",
                "meerkat://jobs/{label}{?domain}",
            ], .jobs),
        .init(
            "Control jobs", ["jobs start", "jobs restart", "jobs stop", "jobs enable", "jobs disable"],
            ["jobs_start", "jobs_restart", "jobs_stop", "jobs_set_enabled"], .jobs),
        .init(
            "Register jobs", ["jobs load", "jobs unload"], [], .jobs,
            "Local only. Registration can run a new executable."),
        .init(
            "Inspect open file descriptors", ["process fds"], [], .overview,
            "The card shows counts. Paths and socket endpoints stay local to the CLI."),
        .init("Quit process", ["process quit"], ["process_quit"], .overview),
        .init(
            "Manage agent", ["agent status", "agent install", "agent uninstall", "agent restart"], [],
            .settings, "Local service control. Restart from Daemon Health."),
        .init(
            "Connect MCP", ["mcp stdio", "mcp http"], [], .developer,
            "Local credentials. Standard I/O requires the CLI."),
        .init(
            "Read agent skills", ["skills list", "skills show"], ["prompts/list", "prompts/get"],
            .developer),
        .init("Install skills", ["skills install"], [], .developer, "Local filesystem access only."),
        .init(
            "Authorize network filter and automation", [], [], .settings,
            "Requires interactive macOS approval."),
    ]

    public static var markdown: String {
        func names(_ items: [String]) -> String {
            items.isEmpty ? "—" : items.map { "`\($0)`" }.joined(separator: ", ")
        }
        let header = ["Operation", "CLI", "MCP", "App", "Restrictions"]
        let rows = all.map { item in
            let policy = item.optIn.isEmpty ? "" : "Opt-in. "
            return [item.operation, names(item.cli), names(item.mcp), item.gui.rawValue,
                (policy + item.note).trimmingCharacters(in: .whitespaces)]
        }
        let widths = header.indices.map { index in
            rows.reduce(header[index].count) { max($0, $1[index].count) }
        }
        let separator = widths.map { String(repeating: "-", count: $0) }
        let table = ([header, separator] + rows).map { row in
            let cells = zip(row, widths).map { $0.padding(toLength: $1, withPad: " ", startingAt: 0) }
            return "| " + cells.joined(separator: " | ") + " |"
        }
        return ([
            "# Meerkat capabilities", "",
            "Generated by `meerkat capabilities`. Opt-in tools require explicit",
            "authorization in `mcp.actions`.", "",
        ] + table).joined(separator: "\n") + "\n"
    }
}
