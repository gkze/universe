/// How a TCC row identifies its client.
public enum TCCClientKind: Int, Codable, Hashable, Sendable {
  /// Application or helper bundle identifier (`client_type = 0`).
  case bundleID = 0
  /// Full executable filesystem path (`client_type = 1`).
  case path = 1
}
