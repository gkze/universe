/**
 * What the shell's generators share: running `mise` in a directory, where
 * mise's config and the XDG directories are, and the files whose change makes
 * a generator's output stale. zsh-completions.ts and man-pages.ts use it.
 */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import { Array, Cause, Config, Context, Effect, FileSystem, Layer, Path, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";

/** A `mise` command failed, or took too long (`timedOut`, which may pass on a retry). */
export class MiseError extends Schema.TaggedError<MiseError>()("MiseError", {
  message: Schema.String,
  timedOut: Schema.optionalKey(Schema.Boolean),
}) {}

/** How long one `mise` command may run before it's killed. */
const commandTimeout = "30 seconds";

/** `mise`, run in a directory so that directory's config resolves the tools. */
export class Mise extends Context.Service<
  Mise,
  {
    /** Run `mise -C <dir> <args>` for what it prints, with `env` on top of the inherited variables. */
    readonly run: (
      dir: string,
      args: readonly string[],
      env?: Subprocess.Options["env"],
    ) => Effect.Effect<string, MiseError>;
  }
>()("@universe/shell/Mise") {
  public static readonly layer = Layer.effect(
    Mise,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      return Mise.of({
        run: (dir, args, env) =>
          Subprocess.output(["mise", "-C", dir, ...args], { cwd: dir, env }).pipe(
            Effect.timeout(commandTimeout),
            Effect.mapError(
              (error) =>
                new MiseError({
                  message: error.message,
                  ...(Cause.isTimeoutError(error) ? { timedOut: true } : {}),
                }),
            ),
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          ),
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
  );
});
