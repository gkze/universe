import Synchronization
import Testing

@testable import MeerkatDaemon

struct PowerAssertionsTests {
    @Test func replacementReleasesThePreviousAssertionExactlyOnce() {
        let released = Mutex<[Int]>([])
        let assertions = PowerAssertions()
        assertions.hold("job") { released.withLock { $0.append(1) } }
        assertions.hold("job") { released.withLock { $0.append(2) } }
        #expect(released.withLock { $0 } == [1])
        assertions.release("job")
        #expect(released.withLock { $0 } == [1, 2])
        assertions.close()
        #expect(released.withLock { $0 } == [1, 2])
    }

    @Test func lateOperationsCannotAffectANewerRun() {
        for closeBeforeHold in [false, true] {
            let released = Mutex<[Int]>([])
            let old = PowerAssertions()
            let next = PowerAssertions()
            if closeBeforeHold { old.close() }
            old.hold("job") { released.withLock { $0.append(1) } }
            old.close()
            next.hold("job") { released.withLock { $0.append(2) } }
            old.release("job")
            old.hold("job") { released.withLock { $0.append(3) } }
            old.close()
            #expect(released.withLock { $0 } == [1, 3])
            next.close()
            next.release("job")
            #expect(released.withLock { $0 } == [1, 3, 2])
        }
    }
}
