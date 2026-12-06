/**
 * Subprocesses by argv (no shell), on Effect's `ChildProcess`: a command that
 * exits with a non-zero status fails with {@link ExitError}.
 */
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { Effect, Schema, Stream } from "effect";
import type { Array } from "effect";

/** A program and its arguments. */
export type Argv = Array.NonEmptyReadonlyArray<string>;

/** Where a command runs, and the variables it gets on top of the inherited ones. */
export type Options = Pick<ChildProcess.CommandOptions, "cwd" | "env">;

/** A command exited with a non-zero status. */
export class ExitError extends Schema.TaggedError<ExitError>()("ExitError", {
  argv: Schema.NonEmptyArray(Schema.String),
  exitCode: Schema.Int,
  stderr: Schema.optionalKey(Schema.String),
}) {
  public override get message(): string {
    const base = `\`${this.argv.join(" ")}\` exited with ${String(this.exitCode)}`;
    return this.stderr !== undefined && this.stderr.length > 0 ? `${base}: ${this.stderr}` : base;
  }
}

const command = ([program, ...args]: Argv, options: ChildProcess.CommandOptions) =>
  ChildProcess.make(program, args, { extendEnv: true, ...options });

const succeeded = (argv: Argv, stderr?: string) => (exitCode: number) => {
  if (exitCode === 0) {
    return Effect.void;
  }
  const trimmed = stderr?.trim();
  return Effect.fail(
    new ExitError(
      trimmed !== undefined && trimmed.length > 0
        ? { argv, exitCode, stderr: trimmed }
        : { argv, exitCode },
    ),
  );
};

/**
 * Run a command on this process's terminal: it can prompt (sudo), and its
 * output is the script's.
 */
export const run = Effect.fn("Subprocess.run")(function* (argv: Argv, options?: Options) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  yield* spawner
    .exitCode(
      command(argv, {
        ...options,
        // Effect's Node spawner defaults `detached: true` on POSIX (setsid),
        // which strips `/dev/tty` and breaks interactive `sudo` prompts.
        detached: false,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }),
    )
    .pipe(Effect.flatMap(succeeded(argv)));
});

/**
 * Run a command for what it prints: its standard output, with no input.
 * Standard error is captured and attached to {@link ExitError} on failure.
 */
export const output = Effect.fn("Subprocess.output")(function* (argv: Argv, options?: Options) {
  const handle = yield* command(argv, { ...options, stdin: "ignore" });
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(handle.stdout)),
      Stream.mkString(Stream.decodeText(handle.stderr)),
      handle.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  yield* succeeded(argv, stderr)(exitCode);
  return stdout;
}, Effect.scoped);
