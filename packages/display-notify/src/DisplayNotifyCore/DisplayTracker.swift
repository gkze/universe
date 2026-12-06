/// Tracks the last emitted `DisplayState` and suppresses duplicate transitions.
public struct DisplayTracker: Sendable {
  /// The most recently emitted state, or `nil` before the first observation.
  public private(set) var lastState: DisplayState?

  /// Creates an empty tracker with no prior state.
  public init() {
    // Starts with no prior observation.
  }

  /// Records a new observation and returns it only when it differs from the
  /// previous state (or is the first observation).
  ///
  /// - Parameter next: The newly observed display state.
  /// - Returns: `next` if the state changed, or `nil` if unchanged.
  public mutating func update(_ next: DisplayState) -> DisplayState? {
    guard next != lastState else {
      return nil
    }
    lastState = next
    return next
  }
}
