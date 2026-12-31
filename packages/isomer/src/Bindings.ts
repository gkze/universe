/**
 * Turn the engine’s schema dump and ABI header into Effect modules for Build.
 * Use Projection only after Generation certifies the current pair. The direct
 * blood-effect path must work before either generated module exists.
 */
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { InvalidExport, direct, generate } from "@universe/blood-effect/Generate";
import { bindingInputs, origins, output, schema } from "#Generation";
import { currentHostPlatform, sharedLibraryPath } from "#Platform";
import { Effect } from "effect";
import { Run } from "effected/commands/Run";

const load = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the module load.
  try: () => import("#Projection"),
  catch: (cause) =>
    new InvalidExport({
      message: `Cannot load Isomer bindings. Regenerate with bun packages/isomer/src/Bin.ts build --project packages/isomer --fresh. ${String(cause)}`,
    }),
});

const strategy = Effect.fn("Isomer.strategy")(function* (
  fresh: boolean,
  build: string,
  { directory, trusted }: Effect.Success<ReturnType<typeof bindingInputs>>,
) {
  const program = `${directory}/blood-effect`;
  if (!fresh && trusted) {
    const { projections } = yield* load;
    return {
      mode: "incremental",
      ...(yield* projections(directory, `${build}/projections`)),
    } as const;
  }
  const declarations = yield* Run.text(
    ChildProcess.make(`${directory}/engine`, ["schema"], {
      cwd: import.meta.dir,
      extendEnv: true,
      stdin: "ignore",
    }),
  );
  return { mode: fresh ? "fresh" : "bootstrap", emit: direct(program), declarations } as const;
});

const project = Effect.fn("Isomer.project")(function* (
  options: {
    readonly check: boolean;
    readonly fresh: boolean;
  },
  build: string,
  candidate?: string,
) {
  const inputs = yield* bindingInputs(build, { candidate, check: options.check });
  const spec = yield* currentHostPlatform;
  const header = `${inputs.directory}/isomer.h`;
  const selected = yield* strategy(options.fresh, build, inputs);
  const { mode, emit, declarations } = selected;
  const projections = yield* generate({
    check: options.check,
    emit,
    modules: [
      {
        header,
        library: sharedLibraryPath(`${build}/current`, spec),
        output,
        provenance: origins.service,
      },
      { declarations, output: schema, provenance: origins.schema },
    ],
  });
  if (candidate !== undefined || !options.check) {
    yield* inputs.certify;
  }
  const worker = selected.mode === "incremental" ? selected.workerEmissions() : 0;
  return { mode, projections, worker };
});

// Observe direct children at the Effect boundary without retaining paths or
// arguments. Only the engine can report the emissions it launched itself.
const tool = (command: ChildProcess.Command) => {
  if (command._tag !== "StandardCommand") {
    return "other";
  }
  const name = command.command.split("/").pop();
  if (name === "blood-effect") {
    return command.args[0] === "observe" ? "observe" : "direct";
  }
  return name === "engine" || name === "clang" || name === "mise" ? name : "other";
};

export const bindings = Effect.fn("Isomer.bindings")(function* (
  ...args: Parameters<typeof project>
) {
  const live = yield* ChildProcessSpawner.ChildProcessSpawner;
  const counts = { engine: 0, clang: 0, mise: 0, observe: 0, direct: 0, other: 0 };
  const measured = ChildProcessSpawner.make((command) =>
    live.spawn(command).pipe(
      Effect.map((child) => {
        counts[tool(command)] += 1;
        return child;
      }),
    ),
  );
  const { worker, ...result } = yield* project(...args).pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, measured),
  );
  return { ...result, bindingLaunches: { ...counts, worker } };
});
