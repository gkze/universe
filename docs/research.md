# Research

Directions kept ready to explore whenever there's appetite. None is planned
work; when one is picked up, its outcome goes in [decisions.md](decisions.md)
and any resulting work in [roadmap.md](roadmap.md).

## The inverted design

**The idea:** combine three things no single tool offers today:

- TypeScript-grade types and ergonomics for defining packages and systems
- Nix-grade content-addressed, attested packaging and provenance
- a Buck2-grade fine-grained build graph

**The proposed shape:**

| Layer                    | Owner                                                                    |
| ------------------------ | ------------------------------------------------------------------------ |
| Frontend                 | Effect on Bun: typed definitions, graph validation, generated BUCK files |
| Build graph              | Buck2                                                                    |
| Store                    | REAPI content store (NativeLink locally)                                 |
| Nix compatibility, later | Snix or Casita                                                           |
| Provenance               | Sigstore / in-toto                                                       |
| Linux builds             | A remote Linux builder                                                   |

**What's already known:**

- Snix has no macOS builder and isn't foundation-grade yet.
- Buck2 inside a Nix derivation only does cold builds. The workable shape
  runs Buck2 outside the store against a content-addressed cache and projects
  its outputs as store paths, as in Farid Zakaria's "One store, two frontends"
  (2026-10-17) and Jade Lovelace's Snowydeer.
- It's a multi-month effort, which is why Zeus started on mise instead.

**Why it fits universe:** a monorepo meant to hold every project in every
language eventually wants one build graph and one store across all of them.
Effect, already the design basis for TypeScript here, is the natural
frontend.

**A first experiment:** generate BUCK files from Effect definitions for one
small package, and build it with Buck2 against a local NativeLink cache.

## Attribute-selected configuration

**The idea:** configuration units carry attributes, and a device or user is a
query over them, making "which packages does this machine get" a SQL
`SELECT` (Bun's `bun:sqlite`, or DuckDB). Sketched during the first design
pass and dropped as premature; it becomes interesting once there are several
devices and users to compose.

The full history of both is in [decisions.md](decisions.md).
