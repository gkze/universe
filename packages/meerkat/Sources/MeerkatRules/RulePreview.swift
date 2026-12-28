import Foundation
import MeerkatKit

extension EditorSupport {
    public struct Preview: Sendable, Encodable {
        public let diagnostics: [RuleDiagnostic]
        public let formatted: String?
    }

    /// Use a private directory and a fixed basename. Neither client text nor a
    /// file name can select a policy, executable or destination in the live tree.
    public func preview(_ text: String, format: Bool) async throws -> Preview {
        guard let linter else { throw Failed(problems: ["The lint toolchain is unavailable."]) }
        let manager = FileManager.default
        let directory = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(
            at: directory, withIntermediateDirectories: false,
            attributes: [.posixPermissions: 0o700])
        defer { try? manager.removeItem(at: directory) }
        try await write(in: directory)
        let file = directory.appendingPathComponent("preview.ts")
        try text.write(to: file, atomically: true, encoding: .utf8)
        if format {
            let problems = await linter.format(directory)
            return Preview(
                diagnostics: problems,
                formatted: problems.isEmpty ? try String(contentsOf: file, encoding: .utf8) : nil)
        }
        return Preview(diagnostics: await linter.check(directory).diagnostics, formatted: nil)
    }
}
