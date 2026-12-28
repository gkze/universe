import Foundation
import MeerkatKit
import Testing

@testable import MeerkatIPC

struct ConfigurationBoundaryTests {
    @Test func retentionDefaultsOnlyForAnAbsentFile() throws {
        let files = FileManager.default
        let directory = files.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try files.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: directory) }
        let file = directory.appendingPathComponent("meerkat.json")
        #expect(try MeerkatConfiguration.recordingBudget(file: file) == MeerkatConfiguration().samples)
        for invalid in ["{", #"{"samples":{"maxAgeDays":0}}"#, #"{"samples":{"maxMegabytes":9}}"#] {
            try Data(invalid.utf8).write(to: file)
            #expect(throws: MeerkatConfiguration.Invalid.self) {
                try MeerkatConfiguration.recordingBudget(file: file)
            }
        }
        try Data(#"{"samples":{"maxAgeDays":1,"maxMegabytes":10}}"#.utf8).write(to: file)
        let budget = try MeerkatConfiguration.recordingBudget(file: file)
        #expect(budget.maxAgeDays == 1)
        #expect(budget.maxMegabytes == 10)
    }

    @Test func draftAndEffectiveConfigurationAgreeOnPortBoundaries() throws {
        for port in [1023, 1024, 65_535, 65_536] {
            let data = Data(#"{"mcp":{"http":{"port":\#(port)}}}"#.utf8)
            if (1024...65_535).contains(port) {
                try MeerkatConfiguration.validateDraft(data)
                #expect(try MeerkatConfiguration.decode(data).mcp.http.port == port)
            } else {
                #expect(throws: MeerkatConfiguration.Invalid.self) { try MeerkatConfiguration.validateDraft(data) }
                #expect(throws: MeerkatConfiguration.Invalid.self) { try MeerkatConfiguration.decode(data) }
            }
        }
    }

    @Test(arguments: ["log.entry", "power.assertions", "network.flows", "iokit.attached"])
    func eitherDenialOverridesEitherGrant(_ name: String) throws {
        let kind = try #require(EventCatalog.standard.kind(named: name))
        let descriptor = kind.descriptor
        typealias Policy = MeerkatConfiguration.MCP.Events
        #expect(!Policy().allows(descriptor))
        let patterns = [name, descriptor.family + ".*"]
        for grant in patterns {
            #expect(Policy(allow: [grant]).allows(descriptor))
            for denial in patterns {
                #expect(!Policy(allow: [grant], deny: [denial]).allows(descriptor))
            }
        }
    }

    @Test func preferenceDomainMatchingRespectsFileBoundaries() {
        for domain in [DaemonService.bundleIdentifier, DaemonService.daemonBundleIdentifier] {
            #expect(DaemonPaths.isOwnDomain(domain))
            #expect(DaemonPaths.isOwnDomain("/tmp/" + domain.uppercased() + ".PLIST"))
            #expect(!DaemonPaths.isOwnDomain(domain + ".backup.plist"))
            #expect(!DaemonPaths.isOwnDomain("other." + domain))
        }
    }
}
