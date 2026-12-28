import ArgumentParser
import Foundation
import ReleaseVersion
import ToolProcess

// GitHub Actions consumes these outputs from a full checkout.
@main
struct Release: ParsableCommand {
    static let configuration = CommandConfiguration(
        commandName: "release",
        abstract: "Decide whether the declared version is published.",
        subcommands: [Plan.self]
    )
}

struct Plan: ParsableCommand {
    static let configuration = CommandConfiguration(
        abstract: "Print whether the declared version has a release yet, as key=value lines."
    )

    @Option(help: "The declared version.", transform: SemanticVersion.init)
    var version: SemanticVersion

    func run() throws {
        let tags = try Subprocess("/usr/bin/git", ["tag", "--list", SemanticVersion.tagPrefix + "*"]).output()
            .split(separator: "\n").map(String.init)
        let plan = try ReleasePlan(version: version, tags: tags)
        let publish: Bool
        switch plan {
        case .publish: publish = true
        case .alreadyReleased:
            publish = false
            FileHandle.standardError.write(Data("\(version.tag) is already released; nothing to publish\n".utf8))
        }
        print(
            """
            publish=\(publish)
            version=\(version)
            tag=\(version.tag)
            prerelease=\(version.isPrerelease)
            """)
    }
}
