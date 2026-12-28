import Testing

@testable import MeerkatDaemon

struct EffectAdmissionTests {
    @Test func aRetiredOwnerSkipsTheHostLookup() async {
        let decision = await EffectAdmission.check(
            current: { false },
            running: {
                Issue.record("A retired rule reached the host")
                return true
            })
        #expect(decision == .retired)
    }

    private actor Owner {
        var token = 0
        var run = 0
        var current: Bool { token == 0 && run == 0 }

        func retire(reload: Bool, restart: Bool) {
            if reload { token += 1 }
            if restart { run += 1 }
        }
    }

    @Test func changesDuringHostLookup() async {
        for bits in 0..<16 {
            let owner = Owner()
            let live = bits & 1 != 0
            let retired = bits & 14 != 0
            await owner.retire(reload: bits & 8 != 0, restart: false)
            let decision = await EffectAdmission.check(
                current: { await owner.current },
                running: {
                    // Force the cross-actor interleaving, without sleeps.
                    await owner.retire(reload: bits & 2 != 0, restart: bits & 4 != 0)
                    return live
                })
            let expected: EffectAdmission = retired ? .retired : (live ? .admitted : .ended)
            #expect(decision == expected, "history \(bits)")
        }
    }
}
