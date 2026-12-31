# The unit of reuse

**Proposal to test before per-step execution.** Reuse one verified result
for one demanded operation. A plan describes possible work. An evaluation
records the work and observations that supplied a particular value.
A matching key locates candidates. Validation decides which can answer.

**Node key.** Hash a versioned, unambiguous encoding of the operation,
its semantics version, canonical arguments, output kind, ordered child
identities and applicable execution and target platforms. Include the
execution policy and producer contract. Preserve argument order and explicit
absence. Keep mutable facts such as file bytes in the trace unless the
request pins them. Keep request IDs, attempts and temporary paths out of
semantic identity. A trusted host result cannot satisfy an isolation
requirement.

**Recorded trace.** For each observation store the question, the authority
that answered it, the typed answer or verified digest, and its position in
the evaluation. Include negative lookups, membership, selected tools,
environment presence and child values actually consumed. Revalidate in
order against one coherent snapshot. On a changed branch, recompute and
replace the obsolete suffix. Missing evidence, unavailable authority or a
different observation contract forces work. Propagate only a change in the
value the parent consumed. A child can rerun and leave its parent valid.

**Sharing.** Within a plan, repeated edges can name one node without
merging distinct slots or effects. Across plans, share only if the same
node and trace validate for each caller's authority. Coalesce concurrent
requests with compatible inputs. Fence publication by the live attempt.
Keep delivery and cancellation separate per request. The
[current declaration encoding](../packages/isomer/src/Declaration.ts)
expands shared occurrences. Measure repeated subgraphs and unique trees
separately before changing the wire format.

**Value format.** Use a versioned tagged value with a kind and canonical
payload. Keep small scalar answers inline. Represent large bytes and
directory manifests by digest and length. Include the executable flag in
[file identity](decisions.md#separate-artifact-identity-from-filesystem-projection-2026-12-29).
Manifests record sorted names, kinds and child identities. Preserve exact
link target bytes. Key each projection by its declared policy. Verify
bytes on read. Publish the value
and its ordered trace atomically in the [store](isomer-store.md). Keep
producer evidence, execution policy and delivery receipts distinct from
the content digest.

**Proof obligation for step 5.** Drive a shared child through two evaluators
and two consumers. Compare cold, warm, changed, equal-output, branch-switch,
revert and interrupted requests with independent fresh execution. Require
identical observed values and permitted effects, replacement of stale
reads, one shared child execution for concurrent cold requests, and zero
parent launches after equal output. Relate actual records to the
[formal reference](../packages/isomer/src/Reuse.lean). Until that passes,
coexistence of specialized evaluators remains a hypothesis. Delegated
native execution requires a separate decision.
