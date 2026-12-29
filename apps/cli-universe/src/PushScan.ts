/**
 * Scan Git's proposed updates, including intermediate commits and merges.
 */
import * as Script from "effected/bun/runtime";
import { Config, ConfigProvider, Data, Effect, Schema, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { Command } from "effect/cli";
import { Run } from "effected/commands/Run";

const oid = Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u));
const ref = Schema.String.check(Schema.isPattern(/^\S+$/u));
const decodeUpdates = Schema.decodeUnknownEffect(Schema.Array(Schema.Tuple([ref, oid, ref, oid])));

class InvalidPush extends Data.TaggedError("InvalidPush")<{ readonly message: string }> {}

const zero = /^0+$/u;

/** Only validated object IDs enter git log. Ref names can contain shell syntax. */
export const pushRanges = Effect.fn("pushRanges")(function* (input: string) {
  const lines = input.replace(/\n$/u, "");
  const updates = yield* decodeUpdates(
    lines === "" ? [] : lines.split("\n").map((line) => line.split(" ")),
  ).pipe(Effect.mapError(() => new InvalidPush({ message: "Malformed pre-push update" })));
  if (
    updates.some(
      ([name, tip, , base]) =>
        tip.length !== base.length ||
        zero.test(tip) !== (name === "(delete)") ||
        (zero.test(tip) && zero.test(base)),
    )
  ) {
    return yield* new InvalidPush({ message: "Inconsistent pre-push update" });
  }
  // A new ref has no trustworthy lower bound. Include all its ancestors.
  return [
    ...new Set(
      updates.flatMap(([, tip, , base]) =>
        zero.test(tip) ? [] : [zero.test(base) ? tip : `${base}..${tip}`],
      ),
    ),
  ];
});

// Gitleaks can log a Git traversal error and still exit zero. Require silent
// success at error level, draining diagnostics without exposing scan content.
const leakExitCode = 42;
const scanRange = Effect.fn("scanRange")(function* (range: string) {
  const revisions = range
    .split("..")
    .map((id) => `${id}^{commit}`)
    .join("..");
  const handle = yield* ChildProcess.make(
    "gitleaks",
    [
      "git",
      "--redact",
      "--no-banner",
      "--log-level=error",
      `--exit-code=${String(leakExitCode)}`,
      `--log-opts=--root --diff-merges=first-parent --pretty=medium --no-color --no-ext-diff --no-textconv ${revisions} --`,
    ],
    { extendEnv: true, stdin: "ignore", stdout: "ignore" },
  );
  const [errors, status] = yield* Effect.all([Stream.runCount(handle.stderr), handle.exitCode], {
    concurrency: "unbounded",
  });
  if (status === leakExitCode) {
    yield* new InvalidPush({ message: `Gitleaks detected a leak in ${range}` });
  }
  if (errors > 0 || status !== 0) {
    yield* new InvalidPush({
      message: `Gitleaks could not scan ${range}. Check local history and scanner configuration.`,
    });
  }
}, Effect.scoped);

export const scanPush = Effect.fn("scanPush")(function* (input: string) {
  const ranges = yield* pushRanges(input);
  if (ranges.length === 0) {
    return;
  }
  const shallow = yield* Run.text(
    ChildProcess.make("git", ["rev-parse", "--is-shallow-repository"], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  );
  if (shallow.trim() !== "false") {
    yield* new InvalidPush({ message: "Fetch full history before scanning a push" });
  }
  // Keep ranges independent. A base on one ref must not hide another tip.
  yield* Effect.forEach(ranges, scanRange, { discard: true });
});

Script.main(
  import.meta,
  Command.make("scan-push", {}, () =>
    Effect.flatMap(
      Config.String("UNIVERSE_PUSH_REFS").parse(
        ConfigProvider.fromEnv({ preserveEmptyStrings: true }),
      ),
      scanPush,
    ),
  ),
);
