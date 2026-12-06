import Foundation

/// Thread-safe data box for draining a secondary pipe on a background queue.
internal final class LockedDataBox: @unchecked Sendable {
  private let lock = NSLock()
  private var data = Data()

  internal init() {
    // Starts empty.
  }

  internal func store(_ newData: Data) {
    lock.lock()
    data = newData
    lock.unlock()
  }

  internal func read() -> Data {
    lock.lock()
    defer { lock.unlock() }
    return data
  }

  deinit {
    // Nothing to release.
  }
}
