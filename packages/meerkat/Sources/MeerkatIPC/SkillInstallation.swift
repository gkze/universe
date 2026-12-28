import Foundation

extension AgentSkill {
    public struct Conflict: Error, CustomStringConvertible {
        let file: URL
        public var description: String { "\(file.path) has other text; --force replaces it" }
    }

    /// Writes each skill's file and returns them. Every file is checked
    /// before any is written, so a conflict leaves the folder as it was.
    /// Only a missing file is absent: one that isn't this text, including
    /// one that isn't UTF-8, is a conflict, and one that can't be read stops
    /// the install, so nothing the user wrote is replaced unseen.
    public static func install(_ skills: [AgentSkill], into folder: URL, force: Bool) throws -> [URL]
    {
        let files = skills.map {
            (skill: $0, file: folder.appendingPathComponent("\($0.name)/SKILL.md"))
        }
        if !force {
            for (skill, file) in files {
                let existing: Data
                do {
                    existing = try Data(contentsOf: file)
                } catch CocoaError.fileReadNoSuchFile {
                    continue
                }
                if existing != Data(skill.document.utf8) { throw Conflict(file: file) }
            }
        }
        for (skill, file) in files {
            try FileManager.default.createDirectory(
                at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try skill.document.write(to: file, atomically: true, encoding: .utf8)
        }
        return files.map(\.file)
    }
}
