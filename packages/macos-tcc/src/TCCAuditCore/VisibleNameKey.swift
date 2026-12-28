/// Composite key counting visible row display names within a single TCC service
/// pane.
internal struct VisibleNameKey: Hashable {
  internal let service: TCCService
  internal let name: String
}
