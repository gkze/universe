import Foundation

/// What a new rule file holds, and the names one may have: the app's New Rule
/// and `meerkat rules new` both come here, so either makes the same file.
public enum RuleFileSource {
    /// Why a name can't be a rule file's.
    public enum FileNameProblem: Error, Equatable, CustomStringConvertible, Sendable {
        case empty
        case notAFileName
        case declarationFile
        case exists(String)

        public var description: String {
            switch self {
            case .empty: "Enter a name."
            case .notAFileName: "Use letters, digits, spaces, “-”, “_” or “.”, not starting with “.”."
            case .declarationFile: "A .d.ts file only declares types; it can't hold rules."
            case .exists(let file): "\(file) already exists."
            }
        }
    }

    /// `input` as a rule file name (".ts" added when missing), or why it
    /// can't be one. `existing` is compared without regard to case, as
    /// APFS compares names.
    public static func fileName(_ input: String, existing: [String]) -> Result<String, FileNameProblem> {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .failure(.empty) }
        let name = trimmed.hasSuffix(".ts") ? trimmed : trimmed + ".ts"
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " -_."))
        guard name.count > 3, !name.hasPrefix("."), name.unicodeScalars.allSatisfy(allowed.contains) else {
            return .failure(.notAFileName)
        }
        guard !name.hasSuffix(".d.ts") else { return .failure(.declarationFile) }
        if let clash = existing.first(where: { $0.caseInsensitiveCompare(name) == .orderedSame }) {
            return .failure(.exists(clash))
        }
        return .success(name)
    }

    /// A new rule file, valid as written: a timer rule that logs, for the
    /// user to change.
    public static func template(for file: String) -> String {
        let words = RuleFileSource.words(String(file.dropLast(3))).map { $0.lowercased() }
        let name = words.isEmpty ? "rule" : words.joined(separator: "-")
        return """
            // \(file): what this rule watches for, and what it does.
            import { Effect } from "effect";
            import { rule } from "meerkat";

            export const \(RuleFileSource.identifier(words)) = rule({
              name: "\(name)",
              on: "timer",
              params: { every: 300 },
              handle: () => Effect.logInfo("\(name) ran"),
            });

            """
    }

    /// The words of a file name: "xcode-hot" → ["xcode", "hot"]. A word is
    /// made of identifier characters (Unicode XID_Continue, which
    /// JavaScript's ID_Continue matches here), so it can go into an export
    /// name as it is. Anything else, "²" or "½" included, separates words,
    /// and so does "_", for "xcode_hot".
    public static func words(_ name: String) -> [String] {
        name.split { $0 == "_" || !$0.unicodeScalars.allSatisfy(\.properties.isXIDContinue) }.map(String.init)
    }

    /// `words` in camelCase, as a valid identifier for a rule's export;
    /// `empty` when there are none.
    public static func identifier(_ words: [String], empty: String = "rule") -> String {
        guard let first = words.first else { return empty }
        func capitalized(_ word: String) -> String { word.prefix(1).uppercased() + word.dropFirst() }
        let camel = first.lowercased() + words.dropFirst().map(capitalized).joined()
        let starts = camel.unicodeScalars.first?.properties.isXIDStart == true
        return starts && !reservedWords.contains(camel) ? camel : "rule" + capitalized(camel)
    }

    /// Writes a new file, failing rather than replacing one already there.
    /// The daemon makes the rules folder when it starts, so it may not exist
    /// yet.
    public static func create(_ url: URL, text: String) throws {
        try FileManager.default.createDirectory(
            at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try Data(text.utf8).write(to: url, options: .withoutOverwriting)
    }

    private static let reservedWords: Set<String> = [
        "await", "break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete", "do",
        "else", "enum", "export", "extends", "false", "finally", "for", "function", "if", "implements", "import",
        "in", "instanceof", "interface", "let", "new", "null", "package", "private", "protected", "public",
        "return", "static", "super", "switch", "this", "throw", "true", "try", "typeof", "var", "void", "while",
        "with", "yield",
    ]
}
