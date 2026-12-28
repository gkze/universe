import Synchronization

/// One dispatcher run owns its assertions. A stopped run stays closed even
/// while an earlier call to the OS is finishing. Callbacks run outside the lock.
final class PowerAssertions: Sendable {
    private typealias Release = @Sendable () -> Void
    private let held = Mutex<[String: Release]?>([:])

    func hold(_ id: String, release: @escaping @Sendable () -> Void) {
        let previous = held.withLock { entries -> Release? in
            guard entries != nil else { return release }
            return entries?.updateValue(release, forKey: id)
        }
        previous?()
    }

    func release(_ id: String) {
        let previous = held.withLock { $0?.removeValue(forKey: id) }
        previous?()
    }

    func close() {
        let previous = held.withLock { entries in
            defer { entries = nil }
            return entries
        }
        for release in (previous ?? [:]).values { release() }
    }

    deinit { close() }
}
