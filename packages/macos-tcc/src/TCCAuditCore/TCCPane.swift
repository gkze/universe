import Foundation

/// System Settings deep-link suffixes for the privacy panes.
public enum TCCPane: String, CaseIterable, Codable, Hashable, Sendable {
  /// Accessibility pane.
  case accessibility = "Privacy_Accessibility"
  /// Developer Tools pane.
  case developerTool = "Privacy_DeveloperTool"
  /// Full Disk Access pane.
  case fullDiskAccess = "Privacy_AllFiles"
  /// Input Monitoring pane.
  case inputMonitoring = "Privacy_ListenEvent"
  /// Send Keystrokes pane.
  case postEvent = "Privacy_PostEvent"
  /// Screen Recording pane.
  case screenRecording = "Privacy_ScreenCapture"

  /// TCC service backed by this privacy pane.
  public var service: TCCService {
    switch self {
    case .accessibility:
      .accessibility

    case .developerTool:
      .developerTool

    case .fullDiskAccess:
      .fullDiskAccess

    case .inputMonitoring:
      .inputMonitoring

    case .postEvent:
      .postEvent

    case .screenRecording:
      .screenRecording
    }
  }

  /// Accessibility title System Settings displays for this privacy pane.
  ///
  /// Derived from `TCCService.pageLabel` so audit output and pane verification
  /// share a single source of truth.
  public var label: String {
    service.pageLabel
  }

  internal var usesOverview: Bool {
    switch self {
    case .accessibility, .developerTool, .fullDiskAccess, .postEvent:
      true

    case .inputMonitoring, .screenRecording:
      false
    }
  }

  /// Entry point for the pane or the Privacy & Security overview.
  ///
  /// On macOS 27.3 the legacy Accessibility suffix opens a different service.
  /// The other overview routes have no working direct link on that release.
  public var deepLinkURL: URL? {
    let destination = usesOverview ? "Privacy" : rawValue
    return URL(string: "x-apple.systempreferences:com.apple.preference.security?\(destination)")
  }
}
