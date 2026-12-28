import Foundation
import TCCAuditCore

internal final class VirtualClock: @unchecked Sendable {
  private var elapsed: TimeInterval = 0

  internal var clock: TCCClock {
    TCCClock(
      now: { self.elapsed },
      sleep: { self.elapsed += $0 },
    )
  }

  deinit {
    // Nothing to release.
  }
}
