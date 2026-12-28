/// TCC service keys backing the System Settings privacy panes.
public enum TCCService: String, CaseIterable, Codable, Hashable, Sendable {
  /// Accessibility (`Privacy_Accessibility`).
  case accessibility = "kTCCServiceAccessibility"
  /// Developer Tools (`Privacy_DeveloperTool`).
  case developerTool = "kTCCServiceDeveloperTool"
  /// Full Disk Access (`Privacy_AllFiles`).
  case fullDiskAccess = "kTCCServiceSystemPolicyAllFiles"
  /// Input Monitoring (`Privacy_ListenEvent`).
  case inputMonitoring = "kTCCServiceListenEvent"
  /// Send Keystrokes (`Privacy_PostEvent`).
  case postEvent = "kTCCServicePostEvent"
  /// Screen Recording (`Privacy_ScreenCapture`).
  case screenRecording = "kTCCServiceScreenCapture"

  /// System Settings privacy pane backing this service.
  ///
  /// Every classified service maps to an addressable pane so `audit` and
  /// `clean` always agree on which entries are actionable.
  public var pane: TCCPane {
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

  /// Human-readable System Settings page label for this service.
  public var pageLabel: String {
    switch self {
    case .accessibility:
      "Accessibility"

    case .developerTool:
      "Developer Tools"

    case .fullDiskAccess:
      "Full Disk Access"

    case .inputMonitoring:
      "Input Monitoring"

    case .postEvent:
      "Send Keystrokes"

    case .screenRecording:
      "Screen & System Audio Recording"
    }
  }
}
