# How small can the interface be?

Start with `pure`, `bind` and `perform` as the candidate library
interface for [Isomer](../packages/isomer). A reviewer still
needs to distinguish the [five semantic roles](isomer-algebra.md).
Shrinking the interface is useful only if the evaluator can still see
why it may reuse, reorder, retry or refuse each operation.

## Compare the two candidates

Take a survey that reads the station index, chooses a sensor and
publishes its reading. A plan can describe the alternatives even when
only one will run. A newly discovered sensor may fall outside that list.
Reading the index and writing a publication require different grants.

| Question                    | Five roles                                                                                     | Three operations                                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| What does the author write? | Pure values, dependent demand, observations, runs and reconciliation.                          | Introduce a value, choose a continuation or request a typed effect.                                                     |
| What might become simpler?  | Separate observation and mutation obligations are visible at call sites.                       | New combinations of trusted operations need no extension to the sequencing interface.                                   |
| What can go wrong?          | Making every reconciliation a primitive can couple the evaluator to each destination's policy. | A generic request can conceal writes, retries, interference or a lifetime boundary.                                     |
| What would rule it out?     | An implementation that requires a new core instruction for each controller or recipe.          | An implementation that loses a safety check or cannot recover the dependency structure needed for the same work budget. |

In the three-operation interface, `pure(a)` supplies a typed immutable
value. `bind(m, k)` demands `m` and resumes a restricted, identified
continuation with its result. The code identity and captured inputs of
`k` must survive replay. `perform(request)` names a checked operation
with a result schema. The trusted handler chooses how to satisfy it.
A string naming a host function, a serialized closure or a Boolean
claim of safety is insufficient.

[Plotkin and Pretnar](https://arxiv.org/abs/1312.1399) separate operations
from their interpretations. [Kiselyov and Ishii](https://okmij.org/ftp/Haskell/extensible/more.pdf)
expose continuations in a freer representation. These are reasons to test
a small interface. Neither result establishes that a continuation is
serializable, reproducible or authorized in a later process.

## Preserve structure through planning

Use the following as a candidate intermediate representation. These are
design distinctions, with no proposal to add six wire instructions.

- **Pure** supplies a value. **Map** retains a named, deterministic
  transformation and its captures. It can lower to bind followed by pure.
- **All** exposes inputs with no value dependency between them. A
  sequential bind chain can preserve the reference result yet hide the
  second ready input from a scheduler that sees only the next request.
- **Select** exposes a known set of alternatives. Demand the selector
  before following an edge. **Bind** also allows a newly discovered edge.
  A closed switch cannot represent an arbitrary new sensor address.
- **Perform** preserves the typed operation, its implementation identity,
  required authority and evidence contract. It never carries the grant.

[Selective applicatives](https://doi.org/10.1145/3341694) motivate keeping
known choices visible. [Haxl](https://simonmar.github.io/bib/papers/haxl-icfp14.pdf)
demonstrates why independent requests can enable batching. Neither
justifies starting a denied branch or commuting two writes.

The [computation model](../packages/isomer/src/computation.qnt) compares
a structured interpreter with a separate lowering and interpreter over
the same provider. Each program makes at most two requests. The seven
programs run in 240 worlds with fixed read results, including failures
and denials, and three cancellation points. The reference evaluates left
first and stops on the first failure. It compares answers, ordered
observations and the final mutable cell.

Two successful immutable reads can reverse if timing is unobserved and
the evidence is restored to declaration order. Reversing a write and a
read changes the observed value. Cancellation after the first request
can leave different state even when both answers say cancelled. Swapping
a denial and a failure changes the reported error. The model checks
these schedules. Arbitrary concurrent histories remain open. An optimization
must also preserve authorized access, observable failure order, cleanup
and allowed interference under the actual provider's contract.

[Forward Build Systems, Formally](https://arxiv.org/abs/2202.05328)
uses ordered execution as a reference under explicit assumptions.
[Adapton](https://matthewhammer.org/adapton/) motivates evaluating only
demanded dependencies. For Isomer, compare against a fresh reference,
then switch between equal branches and mutate the newly selected input.
The old trace must no longer govern reuse.

[Deterministic Parallel Java](https://dpj.cs.illinois.edu/DPJ/Publications_files/DPJ-OOPSLA-2009.pdf)
uses effects on regions to reason about interference. Two independent
return values can conceal a shared write. Require a trusted account of
possible reads and writes before reordering. Record actual demanded
effects for validation, including partial completion after cancellation.
A trace from yesterday cannot authorize speculative access today.

## Allocate the obligations

| Contract under perform | Trusted provider                                                                                                                                              | Evaluator or owner                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Observe                | Enforce read authority. Report resource identity, result, validity and coherent revision, distinguishing absence, failure and denial.                         | Track the consumed projection. Check validity and replace obsolete dependencies.                            |
| Run                    | Enforce isolation, permitted reads and writes, interference constraints, resource limits and output validation. Supply evidence of the actual implementation. | Schedule only compatible work. Require separate evidence for deterministic reuse, sharing and safe retries. |
| Change a destination   | Authenticate the caller, fence stale attempts, condition the mutation on live state and atomically record any promised deduplication.                         | Persist intent before submission. Recover through the destination's evidence. Stop on uncertainty.          |
| Use a scoped resource  | Authenticate grants and enforce the lease, instance and epoch on each use.                                                                                    | Track demand through readiness, cancellation and last release. Reconcile after interruption.                |

Reconciliation can be a library loop when the provider supplies the
necessary operations. Observe, compare with the desired state, submit
a conditional change, then observe again. Consider an observation of
value A at revision 1. Another writer changes it to B and back to A.
Checking only the value misses that history. A separate version check
followed by an unconditional write still races. Compare the expected
revision **at the destination in the same transaction as the write**.
On conflict, reread and reconsider the plan.

[Kubernetes controllers](https://kubernetes.io/docs/concepts/architecture/controller/)
motivate the loop. The [API's version preconditions](https://kubernetes.io/docs/reference/using-api/api-concepts/)
motivate the conditional change. A provider without such a guarantee
must restrict the operation, establish exclusive control or refuse it.
The current [private delivery mechanism](../packages/isomer/src/snapshot.blood)
does not establish a general conditional update contract.

## Separate identity from time

| Identity               | Example                                                                | Changes on retry?                                                    |
| ---------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Declaration            | The named survey procedure at a particular code revision.              | A code change needs an explicit compatibility decision.              |
| Configured computation | That procedure with captures, platform and semantic options bound.     | A changed binding may require a different computation.               |
| Value                  | The canonical bytes of the reading.                                    | Equal content retains its identity.                                  |
| Observation            | The projected reading of this sensor at this revision.                 | Revalidate on a new revision even when the projected value is equal. |
| Logical intent         | Publish this reading once for this caller in this destination's scope. | No. Persist the ID and bind its parameters before dispatch.          |
| Attempt                | One authorized submission under a fenced owner.                        | Yes. Reject obsolete tickets even if the process restarts.           |

These distinctions need no fixed number of stored IDs.
[Fungi](https://arxiv.org/abs/1808.07826) motivates tracking stable names
and their scopes. A name can identify a candidate after an edit without
establishing that the old result is usable. Begin with exact equality.
Version any weaker equivalence and prove it preserves the particular
consumer's result. A presence check can ignore a file's text. A copy
cannot. Even when the presence stays equal, replace the read evidence.

Two orders for the same payload may require two effects. One order
submitted twice requires at most one. Reject a token reused with different
parameters. [AWS's idempotent API design](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/)
motivates an explicit caller token. [RIFL](https://web.stanford.edu/~ouster/cgi-bin/papers/rifl.pdf)
identifies the need to store completion with the mutation and make it
available on retry. A local database transaction alone cannot establish
that property for an independent destination.

The [intent model](../packages/isomer/src/intent.qnt) gives the destination
a durable ledger and the test an independent event log. A crash between
effect and record permits duplication. Reversing their order can produce
a phantom success. Losing a reply leaves the owner uncertain. Only a
fenced, authoritative lookup or a destination-guaranteed retry can resolve
that ambiguity. The model assumes retained records, authenticated grants
and nonrepeating revisions. Real providers would also need a retention
horizon, routing across failover and a policy for expired or missing
records. An unavailable ledger cannot justify another irreversible write.

The [capture check](../packages/isomer/src/snapshot.blood) rereads
declarations and copied files. Consider live revisions 00 and 11.
Order four reads A, B, A, B. Switching revision before each successive
read gives 01 twice. Neither live revision had those bytes together.
In the [16 possible schedules](../packages/isomer/src/evaluation.qnt),
four pass the equality check and two of those pairs never existed.
These are counts in a finite example. A digest identifies captured
bytes. Require an immutable root or a source snapshot protocol for a
claim about coexistence.

Apply three independent tests.

1. **Reuse across requests.** The result and the observations needed by
   consumers must agree with fresh evaluation under the same inputs,
   semantics and authority. Never duplicate an irreversible action to
   run this comparison.
2. **Recovery of one execution.** Replay recorded decisions in order.
   Match commands to history, retain the intent and distinguish attempts.
   [Temporal replay](https://docs.temporal.io/workflow-execution) and
   [activity failures](https://docs.temporal.io/activity-definition)
   illustrate why an unreported outcome still needs retry discipline.
3. **Current external truth.** Reobserve the destination under current
   authority. A recorded success can coexist with drift. If repair is
   authorized, give the new change its own intent. Replaying the previous
   completion cannot repair anything.

## Author and resume a plan

Aim for ordinary [TypeScript](https://www.typescriptlang.org/) and
[Effect](https://effect.website) libraries within a restricted declaration
language. Retain [independent validation](../packages/isomer/src/plan.blood)
of the portable graph in [Blood](https://blood-lang.org). Treat each
continuation as untrusted input to validation. Keep host I/O behind
authorized handlers. Consider three ways to resume.

| Representation                                                   | Advantage                                                               | Failure to test                                                                       |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Stage a typed graph before execution                             | Inspect all known alternatives and requirements without running a tool. | A new address discovered at runtime needs a representable continuation.               |
| Pin an immutable module and function with explicit captures      | Defer dynamic work while retaining code identity.                       | An unavailable module, undeclared global or changed runtime prevents safe resumption. |
| Replay a deterministic declaration against recorded observations | Recover the next demand without serializing the call stack.             | New code may request a different operation at the same history position.              |

[Durable Functions](https://www.microsoft.com/en-us/research/publication/durable-functions-semantics-for-stateful-serverless/)
motivates comparing replay with an explicit reference execution.
Match the code version, command and inputs before consuming history.
Keep compatible old code, validate an explicit migration or refuse to
resume. Never replay an unacknowledged external action as a fresh call.
The current [interpreter](../packages/isomer/src/Interpret.ts) supports a
restricted static subset. It cannot replay arbitrary JavaScript.

## Decide scope and adoption separately

[Wu, Schrijvers and Hinze](https://people.cs.kuleuven.be/~tom.schrijvers/Research/papers/haskell2014.pdf)
show why the extent of a scoped operation and the order of handlers
matter. A lease can identify who may use a resource. It may still fail
to express which nested computations must finish before release.
Keep **Scope** open. Challenge the [lease model](../packages/isomer/src/evaluation.qnt)
with cancellation between acquisition and registration, a child escaping
its parent and a restart during release. Require a structured scope if
the simpler construction cannot preserve ownership and cleanup.

Use the following scenarios to challenge the design progressively.
They do not replace the [target ladder](isomer.md#target-ladder) or
authorize rollout.

| Priority | Scenario                                                                         | Decisive check                                                                                  |
| -------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| P0       | Foundations                                                                      | Preserve the reference semantics, authority and work bounds through lowering.                   |
| P1       | Builds, packages, tests and tasks                                                | Compare installed artifacts and observed work with independent clean builds.                    |
| P2       | Universe environments, toolchains, installation and user or device configuration | Refuse replacement after drift. Retain the operator's chosen ownership per dependency.          |
| P3       | CI/CD, deployment, infrastructure and services                                   | Lose an acknowledgment, replace an owner and demonstrate safe recovery or explicit uncertainty. |
| P4       | IDE, data, scientific and general durable workflows                              | Change one consumed projection and compare the demanded result with a fresh evaluation.         |

None of these papers or bounded checks proves minimality, establishes
the implementation's refinement of the models or qualifies a new provider.

## Open choices

Use one candidate reference semantics for demand, requested effects
and durable steps. Require a separate argument for each obligation.
The [bootstrap audit](isomer-domains.md#bootstrap-adapters-and-projects)
and [qualification questions](isomer.md#open-questions) track the
implementation separately.

| Area         | Current direction                                                                                                                                       | What remains to settle                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Algebra      | Lead with three operations. Compare with the five roles.                                                                                                | Does a scoped region require its own operation to preserve lifetime and cancellation?                                                                                    |
| Composition  | Keep explicit structure and qualified handlers.                                                                                                         | Which parallel schedules preserve observations, grants, failures and completed writes?                                                                                   |
| Identity     | Use exact equality by default.                                                                                                                          | What evidence permits a consumer-specific projection across versions?                                                                                                    |
| Time         | Separate revisions, replay histories and current observations.                                                                                          | Which providers supply coherent snapshots, atomic publication and recoverable destination evidence?                                                                      |
| Language     | Restrict declarations and validate a portable graph.                                                                                                    | Which representation preserves dynamic continuations and code compatibility at acceptable cost?                                                                          |
| Verification | Use [Lean 4](https://lean-lang.org/) for general proofs, [Quint](https://quint-lang.org/) for operational models and direct implementation comparisons. | Extend [tracked tree consistency](../packages/isomer/src/Reuse.lean) to indexed graphs, failure and limits. Establish refinement before transferring a theorem to Blood. |

For every extension, distinguish the model theorem, bounded schedules,
[implementation examples](../packages/isomer/src/Coordinator.integration.ts)
and [performance and platform gates](isomer.md#acceptance-gates-across-steps).
A pass in one category cannot discharge the others.
