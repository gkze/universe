import Foundation

/// Timing configuration for `TCCRemover` polling and timeouts.
public struct TCCRemovalTimings: Sendable {
  /// Default maximum wait for user Touch ID / password authentication.
  public static let defaultAuthTimeout: TimeInterval = 180.0
  /// Default poll interval while awaiting row disappearance.
  public static let defaultPollInterval: TimeInterval = 0.5
  /// Default maximum wait for System Settings to navigate to the target pane.
  public static let defaultPaneTimeout: TimeInterval = 5.0
  /// Default poll interval while waiting for the pane title.
  public static let defaultPaneInterval: TimeInterval = 0.25

  /// Default interactive timing values matching System Settings behavior.
  public static let standard = Self(
    authTimeout: defaultAuthTimeout,
    pollInterval: defaultPollInterval,
    paneTimeout: defaultPaneTimeout,
    paneInterval: defaultPaneInterval,
  )

  /// Maximum wait in seconds for user Touch ID / password authentication.
  public let authTimeout: TimeInterval
  /// Delay in seconds between disappearance polls.
  public let pollInterval: TimeInterval
  /// Maximum wait in seconds for System Settings to switch to the expected
  /// pane.
  public let paneTimeout: TimeInterval
  /// Delay in seconds between pane-title polls.
  public let paneInterval: TimeInterval

  /// Creates removal timing settings.
  ///
  /// - Parameters:
  ///   - authTimeout: Maximum wait in seconds for user authentication.
  ///   - pollInterval: Delay between row disappearance polls.
  ///   - paneTimeout: Maximum wait for the target pane title to appear.
  ///   - paneInterval: Delay between pane-title polls.
  public init(
    authTimeout: TimeInterval = defaultAuthTimeout,
    pollInterval: TimeInterval = defaultPollInterval,
    paneTimeout: TimeInterval = defaultPaneTimeout,
    paneInterval: TimeInterval = defaultPaneInterval,
  ) {
    self.authTimeout = authTimeout
    self.pollInterval = pollInterval
    self.paneTimeout = paneTimeout
    self.paneInterval = paneInterval
  }
}
