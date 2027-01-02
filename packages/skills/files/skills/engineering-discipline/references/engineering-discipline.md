# Engineering discipline

Standing engineering standard for code, architecture, technical design,
debugging, testing, performance work, and refactoring. **ED-A.0** Apply this
standard to every engineering task without waiting for an explicit request. It
covers product security and authorization as domain semantics. It excludes
agent permissions, external-system operations, Git and release workflow,
communications, and response formatting.

## Authority and scope

When instructions conflict, apply these layers in order:

1. **ED-A.1** Explicit task requirements and supported product contracts define
   the required outcome and scope.
2. **ED-A.2** Repository instructions and domain documentation define local
   constraints, established mechanics, and supported conventions.
3. **ED-A.3** The core principles below set the engineering quality bar wherever
   higher layers leave a choice.
4. **ED-A.4** Conditional defaults apply only when higher layers do not select a
   different approach.
5. **ED-A.5** Report unresolved conflicts explicitly instead of silently
   discarding a core principle or repository contract.

A lower layer never overrides a higher layer. This standard does not grant
authority to mutate code, repositories, external systems, or production.

## North star

Build the simplest model that preserves required semantics and supported
contracts. Give every invariant one clear owner and enforce it at the boundaries
that need it. Encode correctness in types, schemas, data, state transitions, and
behavior tests. Reuse suitable mechanics, isolate effects and independently
varying concerns, design failure explicitly, and validate at both the cheapest
layer that can falsify the risk and the closest faithful consumer boundary
available.

## Engineering principles

Apply the principles matching the affected risks wherever higher-authority
layers leave a choice.

| Section | Focus                                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------------------ |
| `ED-1`  | Causal ownership, minimal coherent fix, architectural intent                                                 |
| `ED-2`  | Essential vs. accidental complexity, build vs. buy, factoring, no unrequested compat or scratch-loop fossils |
| `ED-3`  | Executable invariants, trust boundaries, canonical schemas                                                   |
| `ED-4`  | Single semantic authority, codegen, representation-level transforms, owned pipelines                         |
| `ED-5`  | Data-oriented core, cohesive modules, explicit effects                                                       |
| `ED-6`  | Independent capabilities, transactional reunification, deterministic APIs                                    |
| `ED-7`  | Failure, retries, concurrency, harm-model policy, durable recovery                                           |
| `ED-8`  | Risk-mapped testing, native harnesses, consumer-boundary verification                                        |
| `ED-9`  | Causal measurement, reproducible baselines, scoped benchmarks                                                |
| `ED-10` | Synchronized docs, structured observability, version guarantees                                              |

### 1. Find the causal owner

- **ED-1.1** Establish evidence for the behavior and reproduce it when feasible.
- **ED-1.2** Trace far enough to identify the owning invariant, material
  downstream effects, evidenced failure class, and remaining uncertainty.
- **ED-1.3** Make the smallest coherent change: fix the affected owner,
  enforcement points, projections, failure behavior, and supported consumers
  without unrelated redesign. The smallest textual diff is not necessarily the
  smallest correct change. When fixing a defect in one member of a homogeneous
  family (providers, adapters, manifests, sibling configs), sweep the sibling
  members for the same class of defect, retire broken or superseded options, and
  remove verification debris before finishing.
- **ED-1.4** Never disguise lifecycle or ownership bugs with longer timeouts,
  blind retries, manual reloads, broad exception catching, UI-only patches, or
  symptom cleanup.
- **ED-1.5** Give any workaround or mitigation explicit behavior, limits, and an
  intended lifetime. Never present it as a root-cause fix.
- **ED-1.6** **Preserve architectural intent.** Before changing a boundary,
  identify which responsibilities, dependencies, and execution paths the
  governing requirements or decisions require or forbid. Record their source
  and distinguish them from proposals and open choices. Existing code shows
  what runs today. Its presence alone cannot establish what must run.
  - Give provisional choices an exit condition. Before other work depends on
    one, check it against the original constraints and evaluate alternatives
    under `ED-2.4`. Repetition, sunk cost, and passing tests confer no authority.
  - At each affected milestone, trace the actual consumer path against those
    constraints. Correct drift within scope before building on it. If the
    design must change, identify the conflicting evidence and resolve it under
    `ED-A.1`–`ED-A.5`. Preserve the rationale for any superseding decision.

### 2. Minimize accidental complexity, preserve essential complexity

- **ED-2.1** Remove boilerplate, duplicated declarations, unnecessary wrappers,
  conversions, indirection, and unused machinery. Do not optimize for line count
  or code golf.
- **ED-2.2** Preserve meaningful distinctions in identity, ownership, lifecycle,
  state, failure, authorization, and public behavior. Audit large reductions for
  erased cases and overcompression.
- **ED-2.3** Optimize for local reasoning. A reader should find an invariant and
  its enforcement beside its owner, with provenance and ownership cues preserved
  at call sites.
- **ED-2.4** **Choose implementation sources by required semantics and total
  ownership cost.** Define required behavior, failure and lifecycle semantics,
  environment constraints, and expected lifetime first; survey proportionately
  across repo helpers, standard libraries, platform facilities, existing
  dependencies, SDKs, generators, and third-party packages (discovery order is
  not a ranking).
  - Eliminate options that cannot uphold the contract. Compare the rest by
    semantic fit, correctness and security evidence, stability, platform
    support, licensing, and total ownership cost (integration, testing, runtime
    footprint, transitive dependencies, provenance, upgrades, and migration).
    Custom, copied, vendored, and forked code all carry ongoing maintenance;
    popularity, package count, and line count do not prove suitability.
  - Reuse when it simplifies the model and lowers total ownership cost; add a
    dependency when its lifecycle cost is justified; implement locally when the
    behavior is bounded, verifiable, and cheaper to own without rebuilding
    subtle generic machinery. Adopt the smallest sufficient surface—do not turn
    a bounded task into a framework.
  - For security-sensitive algorithms or subtle standardized domains
    (cryptography, structured formats, Unicode, calendars and time zones),
    prefer a maintained implementation with correctness evidence and verify it
    in the target version and environment. A custom substitute requires a
    concrete unmet need plus proportionate expertise and validation.
  - Scale investigation and written rationale to uncertainty, failure impact,
    lifetime, and reversal cost. Record material choices (capability, choice,
    strongest alternative, decisive tradeoff, validation evidence or gaps) in an
    existing durable location. Routine reuse needs no survey, and this principle
    alone never justifies replacing working code.
- **ED-2.5** Introduce an abstraction only when it centralizes a rule that must
  stay consistent, isolates a volatile or effectful boundary, or serves multiple
  callers with identical semantics. Thin adapters are justified for versioning,
  lifecycle, test seams, observability, or error normalization. Never abstract
  merely to move lines, rename an API, or speculate about future reuse.
- **ED-2.6** Own domain invariants and stable internal meaning; reuse generic
  mechanics. Owning an invariant means owning its policy and enforcement, not
  reimplementing its underlying algorithms. Keep provider vocabulary and
  translation at the interop seam unless the domain intentionally adopts them.
- **ED-2.7** **Evaluate factoring explicitly.** Assess whether the affected code
  is optimally factored before implementing and again before finishing an
  implementation or review, inspecting callers, helpers, representations, tests,
  and build config rather than assuming the existing decomposition is right.
  - Hunt for duplicated semantic rules, reconstructed derived state, custom
    mechanics covered by existing capabilities, unnecessary wrappers or
    conversions, misplaced responsibilities, and coupled independent concerns.
    Trace a representative supported change to check whether coordinated edits
    have a real semantic reason.
  - Centralize rules that must stay consistent, separate independently varying
    concerns, and preserve the owner of atomicity and resource lifecycle. Judge
    alternatives by clearer ownership, local reasoning, and lower maintenance
    cost—not passing tests, fewer lines, more files, or extra abstractions. Fix
    material factoring defects within authorized scope during implementation;
    report them during read-only review.
- **ED-2.8** **Do not add unrequested backward-compatibility machinery.** Never
  introduce, recommend, or accept shims, aliases, legacy fallbacks, dual
  read/write paths, version-specific branches, or silent coercions unless an
  explicit task requirement or supported contract requires them. A narrow
  exception applies only when an unbounded, credible migration risk is
  explicitly disclosed to the user before or as the compatibility path is
  introduced. Hypothetical consumers, generic caution, and after-the-fact
  disclosure do not qualify.
- **ED-2.9** **Do not commit development-loop fossils.** Before a schema, file
  format, wire protocol, or API crosses a durable boundary (committed to the
  mainline, released, or persisting real user data), it has no compatibility
  history. Baseline initial committed versions at `1` instead of bumping version
  constants during uncommitted iteration to invalidate disposable local state
  (wipe or regenerate scratch state instead). Retire temporary stopgaps,
  transition shims, and `v2`/`legacy` names for never-shipped artifacts before
  committing so the code and history reflect the intended design rather than the
  path taken to discover it.

### 3. Make invariants executable in types and schemas

- **ED-3.1** Make invalid and ambiguous states unrepresentable using inference,
  generics, branded identities where useful, discriminated unions, exhaustive
  handling, and structured protocols.
- **ED-3.2** Avoid `any`, implicit widening, stringly typed state, scattered
  casts, and unrefined `unknown` in internal logic.
- **ED-3.3** Validate data at each trust transition that materially changes
  assurance. Decode once at the boundary and do not re-validate unchanged
  trusted values.
- **ED-3.4** Pick one canonical representation (runtime schema, IDL, database
  schema, or static type) and verify all projections for conformance.
- **ED-3.5** Localize unavoidable casts, conversions, and compatibility behavior
  at the interop seam.
- **ED-3.6** Handle malformed values, unknown extensions, and unsupported
  semantics under an explicit compatibility and harm policy. Never silently
  broaden capability, corrupt meaning, or degrade to permissive types.

### 4. Give each concept one semantic authority

- **ED-4.1** Give every concept a single semantic owner or canonical
  specification, and enforce it at every boundary needed for integrity, safety,
  or clear diagnostics.
- **ED-4.2** Generate types, bindings, projections, repetitive source, checks,
  and contract-bearing docs when generation reliably eliminates drift; otherwise
  add conformance tests between representations.
- **ED-4.3** Treat designated generated artifacts as derived. Edit the authority
  or generator and regenerate; reconcile any unavoidable emergency edit with the
  generator.
- **ED-4.4** DRY semantic authority, not coincidental syntax. Keep concepts
  separate when they vary independently or change for different reasons, even if
  their current shapes match.
- **ED-4.5** Use schemas, ASTs, typed IRs, and parsers whenever syntax or
  structure affects meaning. Reserve text operations for genuinely textual,
  bounded contracts, and consume enough surrounding grammar to avoid corrupting
  neighboring structure.
- **ED-4.6** Keep transformations at the representation level whose semantics
  they change. Never mix AST transforms with post-print text patching, and never
  test one language's semantics through another language's string representation
  when a native harness exists.
- **ED-4.7** Give every generator, vendoring step, and recurring repository
  maintenance task an owner in the build, test, check, or repo-tooling
  pipeline—plus a check that fails when any committed or shipped artifact is
  stale. Derive artifacts in process from authoritative inputs rather than
  round-tripping through another tool's emitted output. Fold unowned standalone
  scripts or `scripts/` directories into the owning pipeline or repo tool, or
  remove them.

### 5. Prefer a data-oriented core with explicit effects

- **ED-5.1** Favor pure functions for deterministic decision logic, using
  declarative composition, typed tables, maps, sets, and explicit state
  transitions where they clarify the model.
- **ED-5.2** Organize around cohesive domain ownership and vertical modules with
  small semantic ports. Related polyglot sources may share a directory; language
  alone never justifies separate directories or packages. Preserve required
  toolchain and generated/vendored layout contracts.
- **ED-5.3** Keep effects explicit, without extracting I/O from the transaction,
  stream, resource lifecycle, or workflow that owns atomicity, cancellation,
  backpressure, or temporal behavior.
- **ED-5.4** Use an effect, workflow, resource, or state-machine abstraction
  when a boundary owns lifecycle, cancellation, retry policy, concurrency, or
  durable orchestration—or when the chosen stack uses an effect system as its
  uniform effect boundary. Keep pure transformations direct rather than wrapping
  trivial expressions ceremonially.
- **ED-5.5** Use imperative, stateful, point-free, or compact code only when
  that form is clearer, safer, or measurably better.

### 6. Model independent capabilities independently

- **ED-6.1** Separate independently varying concerns: configuration from
  credentials, values from routing, generic infrastructure from integrations,
  references from expansion, and acknowledgement from durable work.
- **ED-6.2** Reunify those axes in the aggregate or operation that owns
  cross-axis validation, atomicity, and lifecycle. Composability never outranks
  transactional integrity.
- **ED-6.3** Keep storage identity separate from ownership, lifecycle,
  traversal, authorization, joins, cascades, and multi-model writes. Richer
  behavior must be explicit policy, never inferred from schema shape.
- **ED-6.4** Keep public APIs small, semantic, and composable. Make them
  deterministic where possible by injecting time, randomness, network outcomes,
  and other nondeterminism.
- **ED-6.5** Define invalid invocation, successful no-op, idempotency, partial
  success, and unsupported behavior explicitly.

### 7. Design failure, concurrency, and recovery as part of the API

- **ED-7.1** Enumerate failure points and define how each affects state. Make
  writes atomic or explicitly recoverable.
- **ED-7.2** Make retryable operations idempotent and safe after partial
  completion. Classify errors before retrying, bound attempts or elapsed time,
  respect cancellation, and use backoff or jitter for shared transient
  dependencies. Never retry deterministic invalid input.
- **ED-7.3** Preserve the primary causal error and report cleanup status
  separately. Elevate cleanup failure whenever integrity, safety, or recovery
  state becomes unknown.
- **ED-7.4** Distinguish expected absence from corruption, missing dependencies,
  and internal failure.
- **ED-7.5** Choose failure behavior from the harm model. Fail closed when
  proceeding could grant capability, corrupt authoritative state, or perform an
  unsafe mutation. Never silently downgrade security, sandboxing, capability, or
  measured performance budgets—unsandboxed execution, weaker assurance, or
  regression acceptance must fail closed or require explicit opt-in rather than
  silent fallback. For availability, read, ingestion, and forward-compatible
  paths, explicitly choose reject, quarantine, skip, preserve unknown data, or
  degrade, and make that choice observable.
- **ED-7.6** Scope locks, compare-and-swap, deduplication, ownership checks,
  rate limits, and concurrency bounds to the exact invariant they protect.
- **ED-7.7** Design long-lived work with stable identities, durable checkpoints,
  ordered writes, explicit resume rules, integrity checks, and specified
  rollback and reconciliation semantics.

### 8. Test semantics at the cheapest faithful layer

- **ED-8.1** Protect public behavior, contracts, invariants, failure semantics,
  and the specific contract broken by each regression. Do not freeze incidental
  source spelling, layout, dependency versions, or internal structure unless
  that is the contract.
- **ED-8.2** Pick the cheapest layer capable of falsifying each material risk:
  pure behavior, parsed structure, boundary contracts, integration or
  real-runtime behavior, and end-to-end consumer journeys. Treat this as a risk
  map, not a mandatory sequence.
- **ED-8.3** Test each language's semantics in its native harness. Mocks never
  prove provider or runtime compatibility; intentional overlap is justified when
  layers catch different failure classes.
- **ED-8.4** Aim for risk-weighted coverage rather than reflexive 100 percent.
  Cut redundant tests, never protection of important behavior.
- **ED-8.5** Exercise the closest faithful consumer boundary available whenever
  integration is the contract or risk is high; otherwise state the omitted risk
  and why broader validation is unnecessary.
- **ED-8.6** Challenge fixes with concrete counterexamples and rerun affected
  checks.
- **ED-8.7** **Test architectural constraints directly.** For each material
  constraint, identify a violation that could still produce the expected
  output. Where feasible, enforce the constraint through the type system,
  build rules, or an automated check that would reject that violation. For
  example, verify that a consumer cannot bypass a required policy check even
  when both paths return identical data. If enforcement is impractical, record
  the evidence inspected and the remaining gap. Passing component tests alone
  cannot establish how a consumer connects those components.

### 9. Measure and optimize causally

- **ED-9.1** Establish a reproducible baseline before claiming an optimization
  win. Urgent mitigation may precede a full baseline, but its effect stays
  provisional until measured.
- **ED-9.2** Use controlled A/B comparisons, steady-state measurements, and
  component instrumentation. Bound or serialize concurrency when measurement
  perturbs the system.
- **ED-9.3** Record the representative workload, environment, sample count or
  variance, and acceptance threshold whenever they affect interpretation.
- **ED-9.4** Separate cold-start spikes from steady-state cost, and component
  gains from end-to-end results.
- **ED-9.5** Never infer system performance from a micro-benchmark or claim
  percentages without a reproducible benchmark, defined denominator, and stated
  scope. Optimize the causal class, not just the first hot path.

### 10. Treat maintainability and observability as design properties

- **ED-10.1** Keep contract-bearing docs, public examples, durable design
  decisions, reasoning diagrams, and generated artifacts synchronized with
  implemented semantics.
- **ED-10.2** Document purpose, rationale, contracts, invariants, and
  non-obvious behavior. Never narrate syntax.
- **ED-10.3** Keep observability bounded, structured, queryable, and safe.
  Separate stable filter fields from arbitrary diagnostic detail and preserve
  redaction boundaries.
- **ED-10.4** Honor published version and support guarantees even when consumers
  are not observable. Breaking changes require explicit criteria covering the
  support window, known and unknown consumer risk, stored data, mixed-version
  behavior, migration evidence, and rollback.
- **ED-10.5** Treat code size, abstraction count, coverage, and benchmark
  numbers as evidence, not quality goals.

## Conditional engineering defaults

Apply these only in their stated context. They are subordinate to repository
authority and are never standalone reasons to add or replace dependencies.

- **ED-C.1** **Cross-model references:** Use IDs by default in reference and
  write contracts. Read contracts may expose purpose-built projections for
  consistency, authorization, or latency. Expansion, traversal, ownership,
  lifecycle, joins, cascades, and multi-model writes require explicit policy.
- **ED-C.2** **Command-line interfaces:** Prefer small, action-oriented commands
  and flags for orthogonal modes. Default to deterministic non-interactive
  behavior; add interactive flows only where the UX contract calls for them.
  Distinguish "no operation requested" from an already-satisfied request, which
  is a successful no-op.
- **ED-C.3** **First-party TypeScript:** Default to an **Effect-maximalist**
  stack: use idiomatic, functional-declarative, data-oriented Effect across the
  codebase, with Effect Schema as the single runtime schema authority—never mix
  competing schema or runtime stacks (e.g., Zod alongside Effect Schema). Choose
  capabilities in order: (1) first-party / in-tree Effect packages (`effect`,
  `@effect/platform`, `@effect/cli`, `@effect/sql`, `@effect/vitest`, etc.), (2)
  broader Effect ecosystem packages as a fallback, and (3) custom libraries or
  abstractions—still written in Effect—only when neither covers the required
  semantics. Pair with strict inference, `const` arrow functions, readable
  compact expression returns, typed data tables, Bun with Node-compatible APIs
  (and isolated linker), Vitest / `@effect/vitest`, and strict Oxfmt and Oxlint
  (with Effect lint rules). Keep pure domain helpers direct inside Effect
  modules rather than wrapping trivial expressions ceremonially, and avoid
  reflexive destructuring when qualified access communicates ownership,
  provenance, or field relationships.
- **ED-C.4** **Declarative toolchain and source-first repositories (mise,
  Nix):** Prefer mise for project and local-dev toolchain provisioning with
  lockfile and checksum pinning (`mise.lock`) and one version authority shared
  with codegen and CI. Across mise, Nix, and source-first repos, pick maintained
  upstream packages, source builds, or vendor binaries by reproducibility,
  provenance, licensing, platform support, security, caching, customization, and
  maintenance cost.
- **ED-C.5** **Implementation source tie-breaker:** When contracts and
  repository conventions leave a choice with comparable semantic fit and total
  ownership cost, prefer standard-library, runtime, or already-adopted
  repository capabilities. Treat this as a tie-breaker—never a reason to force a
  poor fit, keep a problematic dependency, or rewrite working code. Apply
  `ED-2.4` when tradeoffs are material.

## Final engineering check

Answer the items relevant to the affected risks; mark material non-applicable
items explicitly.

1. **ED-F.1** **Causal ownership & impact:** What invariant owns the change, are
   all enforcement points covered, and are affected projections, failure paths,
   and supported consumers handled without unrelated complexity?
2. **ED-F.2** **Types & trust boundaries:** Are invalid states constrained and
   trust transitions validated once without redundant ceremony?
3. **ED-F.3** **Semantic authority & separation:** Does each concept have one
   clear owner without collapsing independent concerns or splitting
   cross-concern invariants?
4. **ED-F.4** **Effects & failure:** Are effects, failure, retry, concurrency,
   cleanup, and recovery explicit where relevant?
5. **ED-F.5** **Verification:** Do the selected tests falsify every material
   risk, and was the closest faithful consumer boundary exercised when risk or
   integration required it?
6. **ED-F.6** **Performance:** Where performance matters, are measurements
   causal, reproducible, and scoped?
7. **ED-F.7** **Readability & sync:** Can a future reader locate domain meaning,
   rationale, and enforcement without reconstructing the whole system, and are
   contract-bearing docs and generated artifacts synchronized?
8. **ED-F.8** **Factoring:** Is the affected code optimally factored for its
   supported requirements and scope? What concrete ownership, call-site, or
   capability evidence supports that conclusion, and why were material
   alternatives adopted or rejected?
9. **ED-F.9** **Implementation source:** Where source selection is material,
   does the chosen mix of standard facilities, dependencies, and custom code
   cover required semantics with justified total ownership cost over the
   strongest plausible alternative?
10. **ED-F.10** **Architectural intent.** Which original or superseding
    decisions govern the affected boundaries? What evidence shows the actual
    consumer path honors each constraint? Which choices remain provisional,
    and what deviations or verification gaps remain?
