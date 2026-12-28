import ArgumentParser
import Foundation
import MeerkatIPC
import Testing

@testable import meerkat

struct SurfaceTests {
    @Test func allCommandsAreAccountedFor() throws {
        let catalog = SurfaceCapability.all
        #expect(Set(OutputContractTests.leaves(Meerkat.self).map(\.0)) == Set(catalog.flatMap(\.cli)))
        #expect(Set(catalog.map(\.operation)).count == catalog.count)
        #expect(Set(catalog.map(\.gui)) == Set(SurfaceCapability.Page.allCases))
        for item in catalog where item.cli.isEmpty || item.mcp.isEmpty {
            #expect(!item.note.isEmpty)
        }
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let committed = try String(
            contentsOf: root.appendingPathComponent("Capabilities.md"), encoding: .utf8)
        #expect(
            committed == SurfaceCapability.markdown,
            "Regenerate with meerkat capabilities > Capabilities.md")
    }

    @Test func historyRejectsUnboundedReads() {
        #expect(throws: ValidationError.self) { try History.parse(["test", "--limit", "1001"]).run() }
    }
}
