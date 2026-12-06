/// One decoded row from the system TCC `access` table.
public struct TCCEntry: Codable, Equatable, Hashable, Sendable {
  /// Privacy service governed by this row.
  public let service: TCCService
  /// Whether `client` is a bundle identifier or executable path.
  public let kind: TCCClientKind
  /// Recorded authorization state.
  public let auth: TCCAuth
  /// Bundle identifier or absolute executable path.
  public let client: String

  /// Creates a decoded TCC entry.
  ///
  /// - Parameters:
  ///   - service: Privacy service governed by this row.
  ///   - kind: Whether `client` is a bundle identifier or executable path.
  ///   - auth: Recorded authorization state.
  ///   - client: Bundle identifier or absolute executable path.
  public init(service: TCCService, kind: TCCClientKind, auth: TCCAuth, client: String) {
    self.service = service
    self.kind = kind
    self.auth = auth
    self.client = client
  }
}
