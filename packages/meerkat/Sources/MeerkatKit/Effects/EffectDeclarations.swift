import Foundation

/// Renders the effect catalog as the `Grants` interface, the Effect
/// `Context.Service` classes, and `RuleServices<G>` in the generated
/// `meerkat` module. The request and result interfaces the effects name are
/// declared with the event payloads (`TypeScriptDeclarations`).
enum EffectDeclarations {
    static func lines() -> [String] {
        let catalog = EffectCatalog.standard
        var lines = ["/** What a rule may do. The daemon refuses any effect not granted here. */"]
        lines.append("export interface Grants {")
        lines += render(grantTree(catalog.grants), indent: "  ")
        lines.append("}")
        lines.append("")

        // Group effects by service name in catalog order.
        var services: [(name: String, grantKey: String?, effects: [EffectDescriptor])] = []
        for effect in catalog.effects {
            let name = effect.serviceName
            if let index = services.firstIndex(where: { $0.name == name }) {
                services[index].effects.append(effect)
            } else {
                services.append((name: name, grantKey: effect.grant.grantKey, effects: [effect]))
            }
        }

        for service in services {
            lines.append("export class \(service.name) extends Context.Service<")
            lines.append("  \(service.name),")
            lines.append("  {")
            for effect in service.effects {
                lines += doc(effect, indent: "    ")
                lines.append("    readonly \(effect.serviceMember): \(signature(effect, indent: "    "));")
            }
            lines.append("  }")
            lines.append(">()(\"meerkat/\(service.name)\") {}")
            lines.append("")
        }

        lines.append("/**")
        lines.append(" * The Effect services available to a rule handler given its `capabilities`.")
        lines.append(" * `State` is always provided; every other service requires its grant.")
        lines.append(" */")
        lines.append("export type RuleServices<G extends Grants> =")
        for (index, service) in services.enumerated() {
            let terminator = index == services.count - 1 ? ";" : ""
            if let key = service.grantKey, let grant = catalog.grant(key) {
                lines.append("  | (G extends \(condition(grant)) ? \(service.name) : never)\(terminator)")
            } else {
                lines.append("  | \(service.name)\(terminator)")
            }
        }
        return lines
    }

    // MARK: Grants

    private final class GrantNode {
        var grant: GrantDescriptor?
        var children: [(String, GrantNode)] = []

        func child(_ name: String) -> GrantNode {
            if let existing = children.first(where: { $0.0 == name }) { return existing.1 }
            let node = GrantNode()
            children.append((name, node))
            return node
        }
    }

    private static func grantTree(_ grants: [GrantDescriptor]) -> GrantNode {
        let root = GrantNode()
        for grant in grants {
            var node = root
            for name in grant.path { node = node.child(name) }
            precondition(node.grant == nil && node.children.isEmpty, "grant \(grant.key) declared twice or nested")
            node.grant = grant
        }
        return root
    }

    private static func render(_ node: GrantNode, indent: String) -> [String] {
        node.children.flatMap { name, child -> [String] in
            if let grant = child.grant {
                return [
                    "\(indent)/** \(escaped(documentation(grant))) */", "\(indent)\(name)?: \(leafType(grant.shape));",
                ]
            }
            return ["\(indent)\(name)?: {"] + render(child, indent: indent + "  ") + ["\(indent)};"]
        }
    }

    private static func leafType(_ shape: GrantDescriptor.Shape) -> String {
        switch shape {
        case .flag: "boolean"
        // `NamedEvent` is generated with the event catalog
        // (`TypeScriptDeclarations`), so a misspelt kind is a type error.
        case .allowList(.eventKind): "{ allow: readonly NamedEvent[] }"
        case .allowList: "{ allow: readonly string[] }"
        case .pathList: "readonly string[]"
        case .level(let levels): levels.map { "\"\($0)\"" }.joined(separator: " | ")
        }
    }

    /// The type a rule's `G` extends when the grant is given; also what
    /// `EventObservation` requires of a kind's observers.
    static func condition(_ grant: GrantDescriptor) -> String {
        let leaf: String =
            switch grant.shape {
            case .flag: "true"
            case .allowList, .pathList, .level: leafType(grant.shape)
            }
        return grant.path.reversed().reduce(leaf) { inner, name in "{ \(name): \(inner) }" }
    }

    // MARK: Methods

    private static func doc(_ effect: EffectDescriptor, indent: String) -> [String] {
        ["\(indent)/** \(escaped(([effect.summary] + needs(effect)).joined(separator: " "))) */"]
    }

    /// What an effect needs besides its grant, from its descriptor.
    private static func needs(_ effect: EffectDescriptor) -> [String] {
        (effect.permission.map { ["Needs \($0.named)."] } ?? [])
            + (effect.automation.map { ["Needs Automation permission for \($0.name)."] } ?? [])
    }

    /// A grant's doc, with what the effects it grants need besides it.
    private static func documentation(_ grant: GrantDescriptor) -> String {
        let effects = EffectCatalog.standard.effects.filter { $0.grant.grantKey == grant.key }
        var notes: [String] = []
        for note in effects.flatMap(Self.needs) where !notes.contains(note) { notes.append(note) }
        return ([grant.doc] + notes).joined(separator: " ")
    }

    /// `<T …>(parameters) => Effect.Effect<Result, Error, R>`, without the method's name.
    private static func signature(_ effect: EffectDescriptor, indent: String) -> String {
        if effect.schemaTransform == "decode" {
            let leading = positionalParameters(effect, indent: indent)
            return
                "<S extends Schema.Top>(\(leading), schema: S) => Effect.Effect<Option.Option<S[\"Type\"]>, MeerkatEffectError | Schema.SchemaError, S[\"DecodingServices\"]>"
        }
        if effect.schemaTransform == "encode" {
            guard case .positional(let names) = effect.arguments, names.count >= 2 else {
                preconditionFailure("\(effect.kind): encode schema transform expects positional arguments ending in value")
            }
            let leading = names.dropLast().map { name -> String in
                guard let field = effect.request.fields.first(where: { $0.name == name }) else {
                    preconditionFailure("\(effect.kind): argument \(name) is not a request field")
                }
                return "\(name)\(field.optional ? "?" : ""): \(TypeScriptDeclarations.type(field.schema, indent: indent))"
            }.joined(separator: ", ")
            let valueName = names.last!
            return
                "<S extends Schema.Top>(\(leading), \(valueName): S[\"Type\"], schema: S) => Effect.Effect<void, MeerkatEffectError | Schema.SchemaError, S[\"EncodingServices\"]>"
        }

        let parameters: String
        switch effect.arguments {
        case .none:
            parameters = ""
        case .request:
            parameters = "request: \(TypeScriptDeclarations.type(effect.requestType, indent: indent))"
        case .positional:
            parameters = positionalParameters(effect, indent: indent)
        }
        switch effect.result {
        case .none:
            return "(\(parameters)) => Effect.Effect<void, MeerkatEffectError>"
        case .value(let schema):
            return
                "(\(parameters)) => Effect.Effect<\(TypeScriptDeclarations.type(schema, indent: indent)), MeerkatEffectError>"
        case .optional(let schema, generic: _):
            return
                "(\(parameters)) => Effect.Effect<Option.Option<\(TypeScriptDeclarations.type(schema, indent: indent))>, MeerkatEffectError>"
        }
    }

    private static func positionalParameters(_ effect: EffectDescriptor, indent: String) -> String {
        guard case .positional(let names) = effect.arguments else {
            preconditionFailure("\(effect.kind): expected positional arguments")
        }
        return names.map { name in
            guard let field = effect.request.fields.first(where: { $0.name == name }) else {
                preconditionFailure("\(effect.kind): argument \(name) is not a request field")
            }
            return
                "\(name)\(field.optional ? "?" : ""): \(TypeScriptDeclarations.type(field.schema, indent: indent))"
        }.joined(separator: ", ")
    }

    private static func escaped(_ doc: String) -> String {
        doc.replacingOccurrences(of: "*/", with: "*\\/")
    }
}