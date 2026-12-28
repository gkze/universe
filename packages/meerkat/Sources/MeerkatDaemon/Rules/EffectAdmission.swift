/// The host answers on a different actor. A successful lookup is a witness
/// of liveness only if the same rule generation spans the lookup. Tokens and
/// run IDs never return to an older generation.
enum EffectAdmission: Sendable {
    case admitted, retired, ended

    static func check(
        current: @Sendable () async -> Bool,
        running: @Sendable () async -> Bool
    ) async -> Self {
        guard await current() else { return .retired }
        let live = await running()
        guard await current() else { return .retired }
        return live ? .admitted : .ended
    }
}
