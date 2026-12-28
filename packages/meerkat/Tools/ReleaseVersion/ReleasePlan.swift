/// Only Meerkat releases participate in version ordering.
public enum ReleasePlan: Equatable, Sendable {
    case publish
    case alreadyReleased

    public struct NotNewer: Error, Equatable, CustomStringConvertible {
        public let version: SemanticVersion
        public let latest: SemanticVersion

        public var description: String {
            "version \(version) is not tagged and precedes the latest release, \(latest); declare a later version"
        }
    }

    /// Decides from the repository's tags. Tags that are not `meerkat/v` followed by
    /// a release version are not releases and are ignored. A version below
    /// the latest release fails rather than publishing out of order.
    public init(version: SemanticVersion, tags: some Sequence<String>) throws(NotNewer) {
        // The last standalone release has no tag in this repository.
        let previous = [SemanticVersion.tagPrefix + "0.2.0-alpha.5"]
        let released = (previous + tags).compactMap { tag -> SemanticVersion? in
            guard tag.hasPrefix(SemanticVersion.tagPrefix) else { return nil }
            return try? SemanticVersion(String(tag.dropFirst(SemanticVersion.tagPrefix.count)))
        }
        if released.contains(version) {
            self = .alreadyReleased
        } else if let latest = released.max(), version < latest {
            throw NotNewer(version: version, latest: latest)
        } else {
            self = .publish
        }
    }
}
