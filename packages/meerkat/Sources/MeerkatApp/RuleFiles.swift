import CryptoKit
import Foundation
import MeerkatRules

/// Unsaved edits to rule files, one JSON file per rule file in the app's
/// support folder, so they outlive the editor and the app.
struct RuleDrafts: Sendable {
    struct Draft: Codable, Equatable {
        /// The file's text when editing started.
        let base: String
        let text: String
    }

    let directory: URL

    static var standard: RuleDrafts {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return RuleDrafts(
            directory: support.appendingPathComponent(Bundle.main.bundleIdentifier ?? "com.gkze.meerkat")
                .appendingPathComponent("Rule Drafts"))
    }

    /// Nil when `file` has no draft; throws when it has one that can't be
    /// read, which isn't the same.
    func load(for file: URL) throws -> Draft? {
        let location = location(file)
        guard FileManager.default.fileExists(atPath: location.path) else { return nil }
        return try JSONDecoder().decode(Draft.self, from: Data(contentsOf: location))
    }

    func exists(for file: URL) -> Bool { FileManager.default.fileExists(atPath: location(file).path) }

    /// Moves an unreadable draft out of the way, under a name no file maps
    /// to, and returns where.
    func setAside(for file: URL) throws -> URL {
        let location = location(file)
        let aside = location.deletingPathExtension().appendingPathExtension("unreadable-\(UUID().uuidString).json")
        try FileManager.default.moveItem(at: location, to: aside)
        return aside
    }

    func save(_ draft: Draft, for file: URL) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(draft).write(to: location(file), options: .atomic)
    }

    func remove(for file: URL) {
        try? FileManager.default.removeItem(at: location(file))
    }

    /// Named by a hash of the file's path: rule files may sit in
    /// subfolders, and the name must not depend on what's legal in one.
    private func location(_ file: URL) -> URL {
        let digest = SHA256.hash(data: Data(file.standardizedFileURL.path.utf8))
        return directory.appendingPathComponent(digest.map { String(format: "%02x", $0) }.joined() + ".json")
    }
}
