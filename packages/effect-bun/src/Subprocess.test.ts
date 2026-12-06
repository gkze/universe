import * as Subprocess from "#Subprocess";
import * as Testing from "#Testing";
import { Effect, Result } from "effect";
import { describe, expect } from "bun:test";

describe("Subprocess.output", () => {
  Testing.effect("returns stdout on zero exit", () =>
    Effect.gen(function* () {
      const out = yield* Subprocess.output(["/bin/echo", "hello"]);
      expect(out).toBe("hello\n");
    }),
  );

  Testing.effect("fails with ExitError including trimmed stderr", () =>
    Effect.gen(function* () {
      const outcome = yield* Effect.result(
        Subprocess.output(["/bin/sh", "-c", "echo 'bad input' >&2; exit 2"]),
      );
      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("ExitError");
        if (outcome.failure._tag === "ExitError") {
          expect(outcome.failure.exitCode).toBe(2);
          expect(outcome.failure.stderr).toBe("bad input");
          expect(outcome.failure.message).toBe(
            "`/bin/sh -c echo 'bad input' >&2; exit 2` exited with 2: bad input",
          );
        }
      }
    }),
  );

  Testing.effect("omits stderr from ExitError when stderr is empty", () =>
    Effect.gen(function* () {
      const outcome = yield* Effect.result(Subprocess.output(["/bin/sh", "-c", "exit 3"]));
      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("ExitError");
        if (outcome.failure._tag === "ExitError") {
          expect(outcome.failure.exitCode).toBe(3);
          expect(outcome.failure.stderr).toBeUndefined();
          expect(outcome.failure.message).toBe("`/bin/sh -c exit 3` exited with 3");
        }
      }
    }),
  );

  Testing.effect("respects cwd and env options", () =>
    Effect.gen(function* () {
      const dir = yield* Testing.temporaryDirectory;
      const out = yield* Subprocess.output(
        ["/bin/sh", "-c", 'printf "%s|%s" "$(pwd -P)" "$SUBPROCESS_TEST_VAR"'],
        { cwd: dir, env: { SUBPROCESS_TEST_VAR: "ok" } },
      );
      expect(out).toBe(`${dir}|ok`);
    }),
  );
});

describe("Subprocess.run", () => {
  Testing.effect("succeeds on zero exit", () => Subprocess.run(["/usr/bin/true"]));

  Testing.effect("fails with ExitError on non-zero exit", () =>
    Effect.gen(function* () {
      const outcome = yield* Effect.result(Subprocess.run(["/usr/bin/false"]));
      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("ExitError");
        if (outcome.failure._tag === "ExitError") {
          expect(outcome.failure.exitCode).toBe(1);
          expect(outcome.failure.stderr).toBeUndefined();
          expect(outcome.failure.message).toBe("`/usr/bin/false` exited with 1");
        }
      }
    }),
  );
});
