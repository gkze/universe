/**
 * Turn the engine’s schema dump and ABI header into Effect modules for Build.
 * Use Projection only after Generation certifies the current pair. The direct
 * blood-effect path must work before either generated module exists.
 */
import { InvalidExport, direct, generate } from "@universe/blood-effect/Generate";
import { activeCertified, certify, origins, output, schema } from "#Generation";
import { ChildProcess } from "effect/process";
import { Effect } from "effect";
import { Run } from "effected/commands/Run";

const load = Effect.tryPromise({
  // oxlint-disable-next-line typescript/promise-function-async -- Effect owns the module load.
  try: () => import("#Projection"),
  catch: (cause) =>
    new InvalidExport({
      message: `Cannot load Isomer bindings. Use --fresh to regenerate. ${String(cause)}`,
    }),
});

const strategy = Effect.fn("Isomer.strategy")(function* (
  fresh: boolean,
  build: string,
  directory: string,
) {
  const program = `${directory}/blood-effect`;
  const trusted = !fresh && (yield* activeCertified(build));
  if (trusted) {
    const { projections } = yield* load;
    return {
      mode: "incremental",
      emit: yield* projections(program, `${build}/projections`),
    } as const;
  }
  return { mode: fresh ? "fresh" : "bootstrap", emit: direct(program) } as const;
});

export const bindings = Effect.fn("Isomer.bindings")(function* (
  options: {
    readonly check: boolean;
    readonly fresh: boolean;
  },
  build: string,
  directory: string,
) {
  const header = `${directory}/isomer.h`;
  const { mode, emit } = yield* strategy(options.fresh, build, directory);
  const declarations = yield* Run.text(
    ChildProcess.make(`${directory}/engine`, ["schema"], {
      cwd: import.meta.dir,
      extendEnv: true,
      stdin: "ignore",
    }),
  );
  const projections = yield* generate({
    check: options.check,
    emit,
    modules: [
      { header, library: `${build}/current/isomer.dylib`, output, provenance: origins.service },
      { declarations, output: schema, provenance: origins.schema },
    ],
  });
  if (
    mode !== "incremental" ||
    directory !== `${build}/current` ||
    projections.some((item) => item.written)
  ) {
    yield* certify(build, directory);
  }
  return { mode, projections };
});
