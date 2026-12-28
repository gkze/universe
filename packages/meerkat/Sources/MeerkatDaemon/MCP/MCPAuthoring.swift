import Foundation
import MCP
import MeerkatIPC
import MeerkatKit
import MeerkatRules

extension MCPService {
    private struct Source: Decodable {
        let text: String
        static let schema = ObjectSchema([.field("text", String.self, doc: "Source text to inspect.")])
    }

    private struct Template: Decodable {
        let file: String
        static let schema = ObjectSchema([
            .field("file", String.self, doc: "A rule name, such as battery.ts.")
        ])
    }

    static let authoringTools: [ToolEntry] = [
        authoringTool("config_check", "Validate meerkat.json without applying it.") { service, text in
            do {
                try MeerkatConfiguration.validateDraft(Data(text.utf8), catalog: service.hub.catalog)
                return try service.ruleReply(["valid": true])
            } catch { throw Refusal(String(describing: error)) }
        },
        authoringTool(
            "rules_template", "Generate a new rule without saving it.", fileName: true) { service, file in
            let name: String
            do { name = try RuleFileSource.fileName(file, existing: []).get() } catch {
                throw Refusal(String(describing: error))
            }
            return try service.ruleReply(["file": name, "text": RuleFileSource.template(for: name)])
        },
        authoringTool("rules_lint", "Lint one isolated TypeScript rule using the bundled policy.") {
            service, text in
            try await service.preview(text, format: false)
        },
        authoringTool("rules_format", "Format a TypeScript rule without saving it.") { service, text in
            try await service.preview(text, format: true)
        },
    ]

    private static func authoringTool(
        _ name: String, _ description: String, fileName: Bool = false,
        run: @escaping @Sendable (MCPService, String) async throws -> CallTool.Result) -> ToolEntry {
        let schema = fileName ? Template.schema : Source.schema
        return ToolEntry(
            name: name,
            listing: { _ in
                Tool(
                    name: name, title: description, description: description,
                    inputSchema: try Value(JSONSchema.document(.object(schema))), annotations: readOnly)
            },
            call: { service, arguments, slots in
                let text: String
                if fileName {
                    let input: Template = try decoded(arguments, schema)
                    text = input.file
                } else {
                    let input: Source = try decoded(arguments, schema)
                    text = input.text
                }
                guard text.utf8.count <= RuleDryRunner.maximumTextBytes else {
                    throw Refusal("Source exceeds 1 MiB.")
                }
                return try await slots.withSlot { try await run(service, text) }
            })
    }

    private func preview(_ text: String, format: Bool) async throws -> CallTool.Result {
        let support = EditorSupport(
            declarations: engine.loader.declarations,
            runtimeDeclarations: engine.loader.runtime?.declarations, configurationSchema: nil,
            linter: engine.configuration.linter)
        do { return try await ruleReply(support.preview(text, format: format)) } catch {
            throw Refusal(String(describing: error))
        }
    }
}
