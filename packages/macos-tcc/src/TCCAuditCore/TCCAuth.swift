/// Authorization state recorded in the TCC `access.auth_value` column.
public enum TCCAuth: Int, Codable, Hashable, Sendable {
  /// Allowed (`auth_value = 2`).
  case allowed = 2
  /// Explicitly denied or never granted (`auth_value = 0`).
  case denied = 0

  /// Short display label (`ON` or `off`) for audit tables and JSON output.
  public var displayLabel: String {
    switch self {
    case .allowed:
      "ON"

    case .denied:
      "off"
    }
  }
}
