import Foundation
import MeerkatIPC
import Testing

@testable import MeerkatDaemon

struct PolicyMatrixTests {
    @Test func actionGrantsAreIndependentAcrossPolicyReplacement() {
        typealias Action = MeerkatConfiguration.MCP.Action
        let names = [
            "rules_reload", "samples_record", "rules_set_enabled", "process_quit",
            "jobs_start", "jobs_restart", "jobs_stop", "jobs_set_enabled",
        ]
        #expect(Set(Action.allCases.map(\.rawValue)) == Set(names))
        var policy = MCPPolicy.standard
        for mask in 0..<(1 << names.count) {
            let wanted = names.enumerated().compactMap { index, name in
                mask & (1 << index) == 0 ? nil : name
            }
            policy = MCPPolicy(.init(actions: wanted.compactMap(Action.init(rawValue:))))
            let allowed = Action.allCases.filter { policy.denial($0) == nil }
            #expect(Set(allowed.map(\.rawValue)) == Set(wanted))
        }
    }

    @Test func directoryAliasesFollowTheCurrentObject() throws {
        let files = FileManager.default
        let root = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: root) }
        let objects = ["unit", "unit-extra", "unrelated"].map { root.appendingPathComponent($0) }
        for object in objects {
            try files.createDirectory(at: object, withIntermediateDirectories: false)
        }
        let link = root.appendingPathComponent("alias")
        for target in objects {
            try files.createSymbolicLink(at: link, withDestinationURL: target)
            for owner in objects {
                let protected = [owner.appendingPathComponent("config").path]
                for suffix in ["config", "config/new", "CONFIG/new", "configuration"] {
                    let entry = CapabilityGrants.entry(link.appendingPathComponent(suffix).path)
                    let touches = CapabilityGrants.protectedPath(touchedBy: entry, in: protected) != nil
                    #expect(touches == (owner == target && suffix != "configuration"))
                }
                let above = CapabilityGrants.resolved(link.path)
                #expect((CapabilityGrants.protectedPath(touchedBy: above, in: protected) != nil) == (owner == target))
            }
            try files.removeItem(at: link)
        }
    }
}
