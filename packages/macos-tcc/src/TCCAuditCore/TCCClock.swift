import Foundation

/// Clock and sleep hooks injected into `TCCRemover` for deterministic testing.
public struct TCCClock: Sendable {
  /// Live monotonic system clock using `ProcessInfo.systemUptime` and
  /// `Thread.sleep`.
  public static let system = Self(
    now: { ProcessInfo.processInfo.systemUptime },
    sleep: { Thread.sleep(forTimeInterval: $0) },
  )

  /// Returns current monotonic timestamp in seconds.
  public let now: @Sendable () -> TimeInterval
  /// Sleeps for the given interval in seconds.
  public let sleep: @Sendable (TimeInterval) -> Void

  /// Creates a clock with custom time and sleep providers.
  ///
  /// - Parameters:
  ///   - now: Monotonic timestamp provider.
  ///   - sleep: Sleep implementation.
  @preconcurrency
  public init(
    now: @escaping @Sendable () -> TimeInterval,
    sleep: @escaping @Sendable (TimeInterval) -> Void,
  ) {
    self.now = now
    self.sleep = sleep
  }
}
