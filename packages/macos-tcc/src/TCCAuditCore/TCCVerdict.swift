/// One typed classification verdict produced for a TCC row.
public enum TCCVerdict: Equatable, Sendable {
  /// A path client whose binary no longer exists and whose display name is
  /// unique.
  case deadPath(TCCEntry, name: String)
  /// An unregistered bundle identifier: hidden from panes and inert.
  case hiddenOrphan(TCCEntry)
  /// A resolvable entry backed by an installed app or existing binary.
  case live(TCCEntry, name: String)
  /// A dead path whose display name collides with another visible row in the
  /// same pane.
  case nameAmbiguous(TCCEntry, name: String, occurrences: Int)
  /// A stale entry protected by device or user policy.
  case policyKept(TCCEntry, reason: String)
  /// An Apple-owned system entry; never a cleanup candidate.
  case system(TCCEntry)
  /// A database row this model does not interpret.
  case unrecognized(TCCUnrecognizedEntry)
}
