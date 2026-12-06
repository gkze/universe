/// A TCC row this audit model does not interpret, along with the reason.
public struct TCCUnrecognizedEntry: Codable, Equatable, Hashable, Sendable {
  /// Rendered raw `service` column value.
  public let serviceKey: String
  /// Rendered raw `client_type` column value.
  public let clientType: String
  /// Rendered raw `auth_value` column value.
  public let authValue: String
  /// Rendered raw `client` column value.
  public let client: String
  /// Specific reason this row was not decoded as a `TCCEntry`.
  public let reason: String

  /// Creates an unrecognized TCC entry diagnostic record.
  ///
  /// - Parameters:
  ///   - serviceKey: Rendered raw `service` column value.
  ///   - clientType: Rendered raw `client_type` column value.
  ///   - authValue: Rendered raw `auth_value` column value.
  ///   - client: Rendered raw `client` column value.
  ///   - reason: Specific reason this row could not be decoded.
  public init(
    serviceKey: String,
    clientType: String,
    authValue: String,
    client: String,
    reason: String,
  ) {
    self.serviceKey = serviceKey
    self.clientType = clientType
    self.authValue = authValue
    self.client = client
    self.reason = reason
  }
}
