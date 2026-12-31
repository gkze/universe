# Isomer domain boundaries

Build a new domain as a library of [Isomer](../packages/isomer)
computations. Before extending the engine, identify an obligation that the
[candidate algebra](isomer-algebra.md) cannot express and show why it
applies beyond one recipe. A new tool, project layout or output convention
belongs in a recipe. A new way to enforce isolation belongs in a provider.

## Audit from the evaluator up

The original planner had dedicated instructions for a
[Swift](https://www.swift.org/) executable and a
[macOS](https://www.apple.com/macos/) application. The executable step
had no dependencies. The application named its inputs but omitted the
bundler. Both hid requirements from inspection. The corrected design
exposes these dependencies in ordinary plans.

### Demand and storage

The [fresh evaluator](../packages/isomer/src/evaluate.blood) follows a
condition and only its selected branch. The
[reuse checker](../packages/isomer/src/reuse.blood) validates evidence
against what each consumer reads. Both operate on a small Boolean language.
The [artifact evaluator](../packages/isomer/src/tree.blood) walks a static
proposal and shares identical transforms within one attempt. It has no
general conditional demand. To bring the two closer, first compare a
selected artifact's trace and result against a fresh walk. Keep the
independent Boolean evaluator as a control for branch selection.

The [relational owner](../packages/isomer/src/owner.blood) commits metadata in
[Turso](https://turso.tech) (`store/owner.db`) and validates stored evidence
before reuse. The
[object store](../packages/isomer/src/artifact.blood) checks length and
digest before returning bytes. The
[work owner](../packages/isomer/src/work.blood) checks generation and
attempt before publication. Storage can retain results and evidence.
Only a live grant can authorize reopening a caller's inputs.

### Admission and execution

[Snapshot admission](../packages/isomer/src/snapshot.blood) checks the
proposal again, limits size and depth, and captures declared sources and
modules under a supplied root. Checking project reads before and after
capture detects persistent drift. It can miss a change that reverses
between checks. Stronger revision guarantees remain open.

The current [worker](../packages/isomer/src/worker.rs) runs a bounded,
import-free [WebAssembly](https://webassembly.org/) (Wasm) transform on
one file. The [sandbox](../packages/isomer/src/sandbox.blood) and
[qualification checks](../packages/isomer/src/qualification.blood) constrain
the provider. Native tool paths, workspace discovery, named tool lookup and
unresolved invocations remain inspection only. Admission must refuse them
before staging, even inside an otherwise valid directory.

### Planning and representation

The [Blood](https://blood-lang.org)
[planner](../packages/isomer/src/plan.blood) checks a postorder proposal.
Each instruction below preserves a distinction a caller or provider needs.
These are representation choices. Their number says nothing about the
number of semantic primitives.

- `Text` and `Tree` introduce bytes and named structure. Known child
  identities permit a sorted tree identity. A pending child keeps the
  parent pending. Delivery still needs a verified manifest and its leaves.
- `Source` requests one file. `Workspace` requests a directory whose
  membership a provider must establish. A root path alone cannot justify
  reuse after a file appears or disappears.
- `Tool` constrains a host path to the execution platform. `RequiredTool`
  leaves the implementation unresolved. `Wasm` selects the restricted
  module contract. None grants permission to run code. An `Executable`
  is a target artifact a tree can carry. It cannot fill a tool slot.
- `Action` declares its output name. `Invoke` needs a provider to locate
  and verify an executable or directory selected by arguments. Both
  depend on a tool and an input directory. Empty `targets` imposes no
  target restriction. An explicit list must include the requested target.
- `Materialize` reconciles a directory at a destination and returns a
  receipt. The current implementation limits delivery to one name under
  private state. A receipt cannot prove the destination still matches.

The execution platform identifies where a tool runs. The target describes
what it produces. Plans cover ARM64 macOS and ARM64 and x86-64
[Linux](https://kernel.org/). Standalone snapshot execution requires ARM64
macOS. Providers must still establish toolchain identity, compatibility,
policy and authority.

### Wire format and declarations

The [protocol](../packages/isomer/src/protocol.blood) exports the types.
[Bindings](../packages/isomer/src/Bindings.ts) uses
[blood-effect](../packages/blood-effect) to derive the
[schemas](../packages/isomer/src/Schema.ts) and
[native interface](../packages/isomer/src/Native.ts). The
[frame adapter](../packages/isomer/src/Frame.ts) derives the worker request
from the generated call schema and leaves output allocation to the worker.
[Declaration](../packages/isomer/src/Declaration.ts) lowers immutable
graphs under a frame budget. [Goals](../packages/isomer/src/Goals.ts)
constructs them. [Requests](../packages/isomer/src/Requests.ts) separates
inspection from realization with caller-supplied roots and read guards.
Replacing instruction variants changes the wire format. Regenerate the
bindings and rebuild matching consumers together. Always validate wire
input independently of the constructors.

The [manifest loader](../packages/isomer/src/Manifest.ts) tracks project
and helper bytes, import resolution, relevant absence and the versions of
the parser, runtime and constructor implementation. The
[interpreter](../packages/isomer/src/Interpret.ts) accepts restricted
expressions. A [fixed set of constructors](../packages/isomer/src/Construct.ts)
checks operands including literal string arrays without dispatching on
Swift. This subset still enumerates allowed platforms and bootstrap
targets. Project code gets no arbitrary host evaluation. Separately, the
[QuickJS](https://bellard.org/quickjs/) [host](../packages/isomer/src/host.rs)
runs a trusted [Effect](https://effect.website)
[bundle](../packages/isomer/src/Declare.ts) for text and transform intents
with fixed macOS platforms. General manifest support in the standalone
binary remains open.

### Bootstrap, adapters and projects

[Bootstrap](../packages/isomer/src/Bootstrap.ts) describes an exception.
The [CLI](../packages/isomer/src/Cli.ts) checks the project root before
admitting the trusted [driver](../packages/isomer/src/bootstrap.blood).
The driver must build the engine before it can call it. Keep seed tools,
native layout assumptions and [activation](../packages/isomer/src/Build.ts)
outside generic goals. [Client](../packages/isomer/src/Client.ts) accepts
neither self-build nor binding requests. The declaration names the target
only. The CLI refuses state, tree and revision options for that path and
supplies check and fresh policy at invocation. Inspection runs no tools.
Raw frame evaluation remains a separate transport.

To remove the exception, first identify the seed tools and their inputs
independently of the generated modules. An ordinary plan would otherwise
need the very [rules](../packages/isomer/src/Rules.ts) and active engine
it must produce. Require a qualified native invocation provider, a second
build from that seed using the ordinary graph, independent clean product
comparisons and safe recovery from interrupted activation. Current
[admission](../packages/isomer/src/snapshot.blood) cannot run this graph.

The [Swift recipe](../packages/isomer/src/Swift.ts)
selects a product or target. Explicit, trusted
[discovery](../packages/isomer/src/SwiftDiscovery.ts) asks
[SwiftPM](https://www.swift.org/documentation/package-manager/) for names.
It emits [handles](../packages/meerkat/src/SwiftExecutables.ts) using
generic constructors and literal argument lists. The
[Meerkat manifest](../packages/meerkat/Isomer.ts) picks handles. SwiftPM
retains authority over membership and resolution. The
[application recipe](../packages/isomer/src/Application.ts) combines a supplied
bundler with a tree of executable and resources and constrains the target.
The application constructor checks each input kind before combining
the inputs into an ordinary tree. A generic invocation alone cannot certify
a particular bundler's conventions. Neither recipe grants execution.
[Discovery](../packages/isomer/src/SwiftDiscovery.ts) checks a generated
helper against the restricted language before publishing it. An importing
project must still fit the shared limits across its whole module graph.

An ordinary discovery goal must load even when the generated handles
are absent or broken. The current manifest imports them eagerly.
Separate discovery from those imports, qualify the package loader and
its reads, then publish only with write authority and an atomic check
of the expected destination. Keep discovery explicit until these conditions
hold. Inspecting a plan must never execute a package manifest.

## Before admitting another provider

Can it identify the complete tool, input membership, execution environment
and selected output without ambient lookup? Can it prove which changes a
consumer can ignore? Exercise
[malformed proposals](../packages/isomer/src/plan_tests.blood)
and [admission refusals](../packages/isomer/src/Standalone.integration.ts)
alongside positive cases. Retain the
[worker qualification](isomer-design.md#qualification-before-accepting-a-worker)
and [acceptance gates](isomer.md#acceptance-gates-across-steps) before
widening execution or reuse.
