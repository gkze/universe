/**
 * What the shell's generators share: running `mise` in a directory, where
 * mise's config and the XDG directories are, and the files whose change makes
 * a generator's output stale. zsh-completions.ts and man-pages.ts use it.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Array, Cause, Config, Context, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";

/** Why a `mise` command failed: non-zero exit/spawn error, or killed after exceeding the timeout. */
export const MiseErrorReason = Schema.Literals(["Exit", "Timeout"]);
export type MiseErrorReason = typeof MiseErrorReason.Type;

/** A `mise` command failed (`Exit`), or took too long (`Timeout`, which may pass on a retry). */
export class MiseError extends Schema.TaggedError<MiseError>()("MiseError", {
  message: Schema.String,
  reason: MiseErrorReason,
}) {}

/** How long one `mise` command may run before it's killed. */
const commandTimeout = "30 seconds";

/** Domain operations over `mise`, run in a directory so that directory's config resolves the tools. */
export class Mise extends Context.Service<
  Mise,
  {
    /** `mise -C <dir> ls --current --json`: raw JSON of the directory's selected tools. */
    readonly list: (dir: string) => Effect.Effect<string, MiseError>;
    /** `mise -C <dir> bin-paths`: non-empty PATH directories for the directory's tools. */
    readonly binPaths: (dir: string) => Effect.Effect<readonly string[], MiseError>;
    /** `mise -C <dir> where <tool>`: the tool's install directory (trimmed). */
    readonly where: (dir: string, tool: string) => Effect.Effect<string, MiseError>;
    /** `mise -C <dir> which <command>`: the resolved executable path (trimmed). */
    readonly which: (dir: string, command: string) => Effect.Effect<string, MiseError>;
    /** `mise -C <dir> exec -- <argv>`: stdout of running `argv` with optional extra `env`. */
    readonly exec: (
      dir: string,
      argv: Subprocess.Argv,
      env?: Subprocess.Options["env"],
    ) => Effect.Effect<string, MiseError>;
    /** `mise -C <dir> usage`: mise's own usage spec. */
    readonly usage: (dir: string) => Effect.Effect<string, MiseError>;
  }
>()("@universe/shell/Mise") {
  public static readonly layer = Layer.effect(
    Mise,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const run = (
        dir: string,
        args: readonly string[],
        env?: Subprocess.Options["env"],
      ): Effect.Effect<string, MiseError> =>
        Subprocess.output(["mise", "-C", dir, ...args], { cwd: dir, env }).pipe(
          Effect.timeout(commandTimeout),
          Effect.mapError(
            (error) =>
              new MiseError({
                message: error.message,
                reason: Cause.isTimeoutError(error) ? "Timeout" : "Exit",
              }),
          ),
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
      return Mise.of({
        list: (dir) => run(dir, ["ls", "--current", "--json"]),
        binPaths: (dir) =>
          run(dir, ["bin-paths"]).pipe(
            Effect.map((out) => out.split("\n").filter((line) => line !== "")),
          ),
        where: (dir, tool) => run(dir, ["where", tool]).pipe(Effect.map((out) => out.trim())),
        which: (dir, command) => run(dir, ["which", command]).pipe(Effect.map((out) => out.trim())),
        exec: (dir, argv, env) => run(dir, ["exec", "--", ...argv], env),
        usage: (dir) => run(dir, ["usage"]),
      });
    }),
  );
}

/**
 * An XDG base directory.
 * @param variable - The variable that names it.
 * @param fallback - Its default, relative to `$HOME`.
 * @returns `$<variable>`, else `fallback` under `$HOME`.
 */
export const xdg = (variable: string, fallback: string): Config.Config<string> =>
  Config.String(variable).pipe(
    Config.orElse(() => Config.String("HOME").pipe(Config.map((home) => `${home}/${fallback}`))),
  );

/** Mise's config directory (~/.config/mise), which composes the device's packages. */
export const configDir = Config.String("MISE_CONFIG_DIR").pipe(
  Config.orElse(() => xdg("XDG_CONFIG_HOME", ".config").pipe(Config.map((dir) => `${dir}/mise`))),
);

/** The file in a generator's output directory listing its inputs, for .zshrc's staleness check. */
export const inputsFile = ".inputs";

/**
 * The files whose change makes a generator's output stale: conf.d (a package
 * added), each file it read, and the mise.lock beside each (tool upgrades).
 * Only the paths that exist, once each.
 */
export const inputsOf = Effect.fn("inputsOf")(function* (dir: string, files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* Effect.filter(
    Array.dedupe([
      path.join(dir, "conf.d"),
      path.join(dir, "mise.lock"),
      ...files.flatMap((file) => [file, path.join(path.dirname(file), "mise.lock")]),
    ]),
    fs.exists,
    { concurrency: "unbounded" },
  );
});
