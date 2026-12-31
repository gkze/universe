import Foundation

/// What rules can do, as a person or an agent reads it: every effect with
/// its Effect service and the grant it needs, then the grants observing
/// needs. `meerkat effects`, `meerkat://effects` and the app's Effects page
/// read this one list.
public struct EffectListing: Sendable, Encodable {
    public struct Entry: Sendable, Encodable, Identifiable {
        public let kind: String
        /// For example, `(yield* Notify).send`.
        public let method: String
        /// `capabilities.notify`; nil for an effect every rule may use.
        public let grant: String?
        public let permission: EventDescriptor.Permission?
        public let summary: String
        /// The request's TypeScript type, inline.
        public let request: String

        public var id: String { kind }
    }

    public struct ObservationGrant: Sendable, Encodable, Identifiable {
        public let grant: String
        public let summary: String

        public var id: String { grant }
    }

    public let effects: [Entry]
    public let observing: [ObservationGrant]

    /// The effect catalog, and the grants observing needs as the event
    /// catalog names them: a grant is an observation grant because some
    /// kind needs it to be observed, in the effect catalog's order.
    public init(effects catalog: EffectCatalog = .standard, events: EventCatalog = .standard) {
        effects = catalog.effects.map { effect in
            Entry(
                kind: effect.kind, method: "(yield* \(effect.serviceName)).\(effect.serviceMember)",
                grant: effect.grant.grantKey.map { "capabilities.\($0)" }, permission: effect.permission,
                summary: effect.summary, request: TypeScriptDeclarations.inlineType(effect.requestType))
        }
        let observed = Set(events.kinds.compactMap { $0.descriptor.observationGrant?.key })
        observing = catalog.grants.filter { observed.contains($0.key) }.map {
            ObservationGrant(grant: "capabilities.\($0.key)", summary: $0.doc)
        }
    }

    public static let standard = EffectListing()
}
