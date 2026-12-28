import Foundation
import MeerkatRules
import Testing

struct RuleFileBoundaryTests {
    @Test func discoveryAndModuleIdentityAgree() throws {
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: folder) }
        let sources = ["entry.ts", "lib/helper.ts"]
        let excluded = ["lib/types.d.ts", ".cache/nested.ts", "lib/node_modules/pkg.ts", "other.js"]
        for path in sources + excluded {
            try RuleFileSource.create(folder.appendingPathComponent(path), text: "")
        }
        #expect(RuleCompiler.ruleSources(in: folder) == sources)
        #expect(sources.map(RuleCompiler.moduleId) == ["entry", "lib/helper"])
        #expect(sources.map(RuleCompiler.moduleId).filter(RuleCompiler.isEntry) == ["entry"])
        #expect(!RuleCompiler.isRuleSource("lib//helper.ts"))
        #expect(!RuleCompiler.isRuleSource("../entry.ts"))
    }

    @Test func validateBeforeCreating() {
        let existing = ["Backup.ts"]
        #expect(RuleFileSource.fileName("  backup\n", existing: existing) == .failure(.exists("Backup.ts")))
        #expect(RuleFileSource.fileName("Types.d.ts", existing: existing) == .failure(.declarationFile))
        #expect(RuleFileSource.fileName("  ", existing: existing) == .failure(.empty))
        #expect(RuleFileSource.fileName(" New File ", existing: existing) == .success("New File.ts"))
        for invalid in ["../Backup.ts", ".hidden", "nested/rule", "a\nb"] {
            #expect(RuleFileSource.fileName(invalid, existing: []) == .failure(.notAFileName))
        }
    }

    @Test func preserveExistingContents() throws {
        let files = FileManager.default
        let folder = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? files.removeItem(at: folder) }
        let url = folder.appendingPathComponent("nested/class.ts")
        let text = RuleFileSource.template(for: "class.ts")
        #expect(text.contains("export const ruleClass"))
        try RuleFileSource.create(url, text: text)
        #expect(throws: (any Error).self) { try RuleFileSource.create(url, text: "replacement") }
        #expect(try String(contentsOf: url, encoding: .utf8) == text)
    }
}
