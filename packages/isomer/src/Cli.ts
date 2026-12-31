/**
 * Expose Isomer to Bin and the Universe CLI. Route seed requests to Build
 * and bounded stdin to Frame. Loading the CLI must work before generation.
 */
import { Argument, Command, Flag } from "effect/cli";
import { Clock, Console, Effect, Option, Path, Stdio, Stream } from "effect";
import { evaluate, projectTree } from "#Client";
import { plan, realize } from "#Requests";
import { Bootstrap } from "#Bootstrap";
import { buildGoal } from "#Build";
import { invalid } from "#Interpret";
import { manifest } from "#Manifest";

const evaluateStdin = Effect.fn(function* (root: Option.Option<string>) {
  // Keep generation usable with both generated modules absent.
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the dynamic import.
  const { evaluateFrame, frameLimit } = yield* Effect.promise(() => import("#Frame"));
  const limit = yield* frameLimit;
  const { stdin } = yield* Stdio.Stdio;
  const buffer = new Uint8Array(limit + 1);
  const length = yield* stdin.pipe(
    Stream.scan(
      () => 0,
      (offset, chunk) => {
        const part = chunk.subarray(0, buffer.length - offset);
        buffer.set(part, offset);
        return offset + part.length;
      },
    ),
    Stream.takeUntil((offset) => offset > limit),
    Stream.runLast,
    Effect.map(Option.getOrElse(() => 0)),
  );
  yield* Console.log(yield* evaluateFrame(buffer.subarray(0, length), Option.getOrUndefined(root)));
});

const flags = {
  name: Argument.String("name").pipe(Argument.optional),
  project: Flag.String("project").pipe(Flag.withAlias("p"), Flag.optional),
  tree: Flag.String("tree").pipe(Flag.withAlias("t"), Flag.optional),
  state: Flag.String("state").pipe(Flag.withAlias("s"), Flag.optional),
  revision: Flag.String("revision").pipe(Flag.withAlias("r"), Flag.optional),
  inspect: Flag.Boolean("inspect").pipe(Flag.withAlias("i"), Flag.withDefault(false)),
  check: Flag.Boolean("check").pipe(Flag.withAlias("c"), Flag.withDefault(false)),
  fresh: Flag.Boolean("fresh").pipe(Flag.withAlias("f"), Flag.withDefault(false)),
  metrics: Flag.Boolean("metrics").pipe(Flag.withAlias("m"), Flag.withDefault(false)),
  stdin: Flag.Boolean("stdin").pipe(Flag.withAlias("S"), Flag.withDefault(false)),
};

type Selection = Effect.Success<ReturnType<typeof manifest>>;
type Policy = {
  readonly snapshot?: string;
  readonly check: boolean;
  readonly fresh: boolean;
  readonly state: Option.Option<string>;
};
// A revision binds the exact declaration evidence to the immutable native
// job. Validate each part at its owner, before allowing even a warm hit.
const select = Effect.fn(function* (
  request: Selection,
  revision: Option.Option<string>,
  realizeProject: boolean,
) {
  if (Option.isNone(revision)) {
    return { request, policy: {} };
  }
  if (!realizeProject || request.value instanceof Bootstrap) {
    return yield* invalid("Revision requires declaration realization with --state");
  }
  const prefix = `${request.digest}.`;
  if (!revision.value.startsWith(prefix)) {
    return yield* invalid("Invalid revision or changed declaration");
  }
  return { request, policy: { snapshot: revision.value.slice(prefix.length) } };
});

const deliver = Effect.fn(function* (
  goal: ReturnType<typeof plan>,
  { root, evidence, digest }: Selection,
  { state, ...pin }: Pick<Policy, "snapshot"> & { readonly state: string },
) {
  const result = yield* evaluate(
    realize(goal, {
      ...pin,
      sources: root,
      state,
      reads: [
        ...Object.entries(evidence.files).map(([path, hash]) => ({ File: { path, digest: hash } })),
        ...evidence.absent.map((path) => ({ Absent: { path } })),
      ],
    }),
  );
  return { result, revision: `${digest}.${result.id}` };
});

const hostPlatform = () => {
  if (process.platform === "linux") {
    return process.arch === "arm64" ? ("LinuxARM64" as const) : ("LinuxX86_64" as const);
  }
  return "MacOSARM64" as const;
};

const dispatchDeclaration = Effect.fn(function* (
  request: Selection,
  goal: ReturnType<typeof plan>,
  policy: Policy,
) {
  if (policy.check || policy.fresh) {
    return yield* invalid("Check and fresh require a bootstrap goal");
  }
  if (Option.isNone(policy.state)) {
    return { result: yield* evaluate(goal) };
  }
  return yield* deliver(goal, request, {
    state: policy.state.value,
    ...(policy.snapshot === undefined ? {} : { snapshot: policy.snapshot }),
  });
});

const dispatch = Effect.fn(function* (request: Selection, policy: Policy) {
  const { value, root } = request;
  if (value instanceof Bootstrap) {
    if (Option.isSome(policy.state) || root !== (yield* Path.Path).dirname(import.meta.dir)) {
      return yield* invalid("Bootstrap requests must belong to the provider project");
    }
    return yield* buildGoal({ target: value.target, fresh: policy.fresh, check: policy.check });
  }
  const current = hostPlatform();
  const goal = plan(value, { execution: current, target: current });
  return yield* dispatchDeclaration(request, goal, policy);
});

const projectDirectory = Effect.fn(function* ({
  tree,
  project,
  state,
  inspect,
  fresh,
  check,
}: Command.Command.Config.Infer<typeof flags>) {
  if (Option.isNone(tree)) {
    return Option.getOrElse(project, () => ".");
  }
  if (Option.isSome(project) || Option.isNone(state) || inspect || fresh || check) {
    return yield* invalid(
      "Use --tree with --state instead of --project for declaration realization",
    );
  }
  return yield* projectTree(state.value, tree.value);
});

type Options = Command.Command.Config.Infer<typeof flags>;

const hasDeclarationOptions = (options: Options) =>
  Option.isSome(options.name) ||
  Option.isSome(options.project) ||
  Option.isSome(options.tree) ||
  Option.isSome(options.revision) ||
  options.inspect ||
  options.check ||
  options.fresh ||
  options.metrics;

const evaluateNamed = Effect.fn(function* (options: Options, name: string) {
  const start = yield* Clock.currentTimeNanos;
  const { request, policy } = yield* select(
    yield* manifest(yield* projectDirectory(options), name),
    options.revision,
    !options.inspect && Option.isSome(options.state),
  );
  const { value, root: _root, ...source } = request;
  if (options.inspect) {
    const goal = value instanceof Bootstrap ? value.target : value.kind;
    yield* Console.log(JSON.stringify({ ...source, goal }));
    return;
  }
  const result = yield* dispatch(request, {
    check: options.check,
    fresh: options.fresh,
    state: options.state,
    ...policy,
  });
  if (options.metrics || !(value instanceof Bootstrap)) {
    yield* Console.log(
      JSON.stringify({
        ...result,
        elapsedNs: Number((yield* Clock.currentTimeNanos) - start),
        ...source,
        tree: Option.getOrUndefined(options.tree),
      }),
    );
  }
});

export const command = Command.make("isomer", flags, (options) =>
  Effect.gen(function* () {
    if (options.stdin) {
      if (hasDeclarationOptions(options)) {
        return yield* invalid("Use --stdin alone or with --state");
      }
      return yield* evaluateStdin(options.state);
    }
    if (Option.isNone(options.name)) {
      return yield* invalid("Provide a declaration name or --stdin");
    }
    return yield* evaluateNamed(options, options.name.value);
  }).pipe(Effect.scoped),
).pipe(
  Command.withDescription(
    "Evaluate a named project declaration, inspect it, or read a stdin frame",
  ),
);
