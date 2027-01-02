# Isomer candidate algebra

Treat [Isomer](../packages/isomer) as a durable, incremental evaluator of
typed, demand-driven computations over immutable values and explicitly
authorized effects. This is a design hypothesis. The
[implementation audit](isomer-domains.md) identifies the smaller scope
that exists today. Compare these five roles with the
[three-operation interface](isomer-contracts.md) before committing to a core.

## Three concepts

- A **value** has a type and a canonical representation. Start with scalars,
  bytes, sequences, records and tagged variants. Immutable references
  allow shared or large content. Verify referenced content on use.
- A **computation** `Computation<A>` describes how to demand a value of
  type `A`. A caller chooses a root. Only demanded work contributes to its
  result and evidence.
- A **capability** is unforgeable authority that a trusted party grants for
  a resource and permission within a scope. A request can name a required
  permission. No requirement, digest, stored value or receipt grants it.

## Five operations to test

The [rule evaluator](../packages/isomer/src/evaluate.blood) expresses
dynamic demand. The [planner](../packages/isomer/src/plan.blood) labels
artifact steps with requirements. These give different views of the
following semantics. Keep graph encoding, public constructors and
provider interfaces free to specialize them.

1. **Pure** introduces values and deterministic transformations. A
   literal file and a sorted directory use the `Pure` requirement. An
   unrecorded clock read would invalidate this classification.
2. **Bind** demands one computation and uses its result to choose the
   next. The continuation needs reproducible identity and explicit
   captures. An arbitrary host closure cannot supply that contract.
   Derive `map` by returning a pure transformed result, `select` by
   choosing a branch and `traverse` by collecting demanded results.
   Retain independent edges for parallel scheduling. Preserve order for
   dynamic demands and reject cycles only on the active path. The rule
   selector demonstrates this distinction. Static plan edges already
   express fixed dependencies.
3. **Observe** reads external state under a grant. Record the resource
   and query, result, coherent revision and validity conditions. Keep
   absence distinct from denial and failure. A source step marked
   `Observe` still needs a provider to obtain this evidence.
4. **Run** asks a qualified provider to execute a declared implementation
   with explicit inputs, requirements and output schema. Check the output
   and retain execution evidence. `Isolate` names one requirement.
   Determinism, reuse, concurrent sharing and retries each need their own
   justification.
5. **Reconcile** checks live state and preconditions, applies authorized
   changes and verifies the result. Delivery uses `Reconcile`. A receipt
   records a past outcome. After an ambiguous irreversible change,
   preserve uncertainty and stop until the provider can establish what
   happened or an operator supplies a recovery decision.

Keep all five distinctions provisionally. For example, treating a live
read as a pure result would discard its validity conditions. Treating
delivery as a reusable run could skip a needed repair after drift. A
reduction must show how it preserves these obligations and survive the
same negative controls. Minimality remains open.

### Mapping across specification documents

| Algebra operation (`isomer-algebra.md`) | Contract operation (`isomer-contracts.md`) | Requirement label (`plan.blood`) |
| --------------------------------------- | ------------------------------------------ | -------------------------------- |
| **Pure**                                | Value construction & transformation        | `Pure`                           |
| **Bind**                                | Dynamic demand & graph composition         | _(graph edge)_                   |
| **Observe**                             | Observation under a capability grant       | `Observe`                        |
| **Run**                                 | Qualified execution (with isolation)       | `Isolate`                        |
| **Reconcile**                           | Live state verification & publication      | `Reconcile`                      |

## Reuse is the evaluator's job

For eligible computations require observational equivalence to an
independent fresh evaluation with coherent inputs, semantics and
authority. Compare results, failures, observable effects and evidence
needed for the next evaluation. Never repeat an irreversible operation
to obtain a comparison. Use an independent model or disposable fixture.

Track actual dependencies and what each consumer observes. When a selector
switches between equal-valued branches, replace the trace. A parent that
only consumes the unchanged answer may reuse it. Change the newly selected
branch next to expose stale evidence. A manifest comment edit must refresh
the declaration evidence. Only consumers with no other dependency on the
manifest bytes may reuse an unchanged projection. A revision pin still
checks exact bytes. Ordinary declarations need no invalidation commands.

## How to falsify the design

Keep each property independently testable. Existing executable controls
cover pieces of the contract. The [Quint](https://quint-lang.org/)
[model](../packages/isomer/src/evaluation.qnt) and finite examples bound
the claims to the states they exercise.

- **Canonical identity.**
  [Planner cases](../packages/isomer/src/plan_tests.blood)
  vary names, bytes, kinds and nesting. Reverse input order too. Reject
  collisions and any encoding that loses observable metadata or topology.
- **Demand.** [Rule cases](../packages/isomer/src/evaluate_tests.blood)
  exercise dormant and active cycles.
  [Reuse cases](../packages/isomer/src/reuse_tests.blood)
  compare snapshot pairs with fresh results. The
  [coordinator test](../packages/isomer/src/Coordinator.integration.ts)
  checks durable trace replacement after an equal branch switch.
- **Observation validity.**
  [Manifest cases](../packages/isomer/src/Manifest.integration.ts)
  change declarations under a pin.
  [Goal cases](../packages/isomer/src/Goals.integration.ts)
  invalidate absence. Also challenge coherent revision capture by changing
  an input and restoring it between checks.
- **Admission.**
  [Standalone cases](../packages/isomer/src/Standalone.integration.ts)
  compare a one-file [Wasm](https://webassembly.org/) transform through
  two entry points and challenge imports, execution limits and corrupt
  objects. A valid plan with an unmet requirement must still fail closed.
- **Mutation recovery.** The same suite challenges destination conflicts
  and stale cancellation. For a future provider, drop an acknowledgment
  after an irreversible write and check that recovery never repeats it.
- **Lifetime.** Try scoped grants, reconciliation and owner-managed leases
  first. Require readiness before use, reject incompatible sharing, cancel
  one of two clients, verify cleanup on last release and fence stale owners
  after crashes during startup and teardown. Add a sixth operation only
  if a specific safety obligation cannot be expressed this way. The
  [two-client model](../packages/isomer/src/evaluation.qnt) exercises
  these cases under assumed fencing, authenticated grants and authoritative
  live observations. It supplies no running service or proof of those
  assumptions.

The [field survey example](../packages/isomer/src/Domain.integration.ts)
challenges the same boundary outside software construction. Combine a
literal catalog and captured field notes into an immutable tree. Request
further processing with a named tool. Inspection should show the unmet
tool requirement and realization must refuse it. A survey instruction in
the engine or interpreter would defeat the example.

## Exercises beyond current execution

Build file values from bytes and observable metadata. Trees add names and
topology. Observe sources, select tools for execution, run actions and
package target executables with their runtime dependencies. Compose an
environment per consumer and reject ambiguous bindings. Derive tests from
runs with explicit fixtures. Deploy by reconciling a verified generation
and checking live health. Try the following counterexamples before
generalizing any of these libraries.

- **Full-source [Linux](https://kernel.org/) bootstrap.** Recursively
  demand toolchains to explicit trusted seeds. Remove a seed and require
  a missing dependency or cycle error even when a host compiler exists.
- **Dependency resolution.** Observe a fixed catalog, solve constraints,
  verify selected content and reconcile a lock only under write authority.
  Reverse discovery order, race a lock writer and try an offline miss.
- **Distributed builds.** Move verified immutable references between
  qualified workers. Reject a stale publisher, corrupt bytes and reuse
  across incompatible authority or implementation boundaries.
- **Database-backed tests.** Reconcile a service, lease it after readiness
  and run with a scoped connection. Prove that concurrent tests cannot
  observe one another's writes before permitting sharing.
- **Machine configuration.** Observe drift, reconcile a generation and
  verify services after activation. Interrupt a migration and require
  recovery to account for mutable data before rollback.

Keep [ownership decisions](isomer-design.md#choose-ownership-independently)
independent of these semantics. Preserve the
[qualification gates](isomer.md#acceptance-gates-across-steps) whenever a
provider moves from inspection to execution.
