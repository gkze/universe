import MeerkatKit
import SwiftUI

/// What rules can do: every effect, where it sits on `ctx`, and the grant
/// and permission it needs, then the grants observing needs. The same list
/// as `meerkat effects` and `meerkat://effects` (`EffectListing`), so a
/// person writing a rule sees what an agent reads.
struct EffectsPage: View {
    @State private var search = ""
    @State private var selection: EffectListing.Entry.ID?
    private let listing = EffectListing.standard

    var body: some View {
        List(selection: $selection) {
            Section("Effects") {
                ForEach(effects) { EffectRow(entry: $0).tag($0.id) }
            }
            if !observing.isEmpty {
                Section("Observing") {
                    ForEach(observing) { grant in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(grant.grant).font(.body.monospaced())
                            Text(grant.summary).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                    }
                }
            }
        }
        .overlay {
            if effects.isEmpty && observing.isEmpty { ContentUnavailableView.search(text: search) }
        }
        .searchable(text: $search, placement: .toolbar, prompt: "Search effects")
    }

    private var query: String { search.trimmingCharacters(in: .whitespaces) }

    private var effects: [EffectListing.Entry] {
        guard !query.isEmpty else { return listing.effects }
        return listing.effects.filter {
            [$0.method, $0.summary, $0.grant ?? ""].contains { $0.localizedCaseInsensitiveContains(query) }
        }
    }

    private var observing: [EffectListing.ObservationGrant] {
        guard !query.isEmpty else { return listing.observing }
        return listing.observing.filter {
            $0.grant.localizedCaseInsensitiveContains(query) || $0.summary.localizedCaseInsensitiveContains(query)
        }
    }
}

/// One effect: its call, what it does, what it needs, and its request's
/// TypeScript type.
private struct EffectRow: View {
    let entry: EffectListing.Entry

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
                Text(entry.method).font(.body.monospaced().weight(.medium))
                Spacer()
                Tag(entry.grant ?? "no grant", prominent: entry.grant != nil)
                if let permission = entry.permission {
                    Tag(EventDescriptor.PermissionNeed.required(permission).note, prominent: true)
                }
            }
            Text(entry.summary).foregroundStyle(.secondary)
            Text(entry.request)
                .font(.caption.monospaced())
                .foregroundStyle(.tertiary)
                .lineLimit(2)
                .textSelection(.enabled)
        }
        .padding(.vertical, 3)
    }
}

/// A grant or permission, in a capsule.
private struct Tag: View {
    let text: String
    let prominent: Bool

    init(_ text: String, prominent: Bool) {
        self.text = text
        self.prominent = prominent
    }

    var body: some View {
        Text(text)
            .font(.caption.monospaced())
            .foregroundStyle(prominent ? .primary : .secondary)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .background(.quaternary, in: Capsule())
    }
}
