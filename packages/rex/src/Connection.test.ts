import * as Testing from "effected/bun/testing";
import { Effect, Option, Result } from "effect";
import { describe, expect } from "bun:test";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";
import { discover } from "#Themes";
import { makeRexConfig } from "rex-sdk";

Testing.effect("the installed SDK negotiates Rex API revision 41", () =>
  Effect.gen(function* () {
    const config = yield* makeRexConfig({ server: "unix:///tmp/rex.sock" });
    expect(config.apiRevision).toBe(41);
  }),
);

describe("discover", () => {
  Testing.effect("preserves explicit URLs without probing the local server", () =>
    Effect.gen(function* () {
      const fake = ScriptedSpawner.make(() => ({}));
      const server = Option.some("unix:///Application%20Support/rex.sock");
      expect(yield* discover(server).pipe(Effect.provide(fake.layer))).toEqual(server);
      expect(fake.spawns).toEqual([]);
    }),
  );

  Testing.effect("uses the CLI endpoint without starting a server", () =>
    Effect.gen(function* () {
      const fake = ScriptedSpawner.make(() => ({
        stdout: '{"endpoint":"unix:///runtime/rex/server.sock","api_revision":41}',
      }));
      expect(yield* discover(Option.none()).pipe(Effect.provide(fake.layer))).toEqual(
        Option.some("unix:///runtime/rex/server.sock"),
      );
      expect(fake.spawns).toMatchObject([
        { command: "rex", args: ["--autostart=false", "server", "status", "--json"] },
      ]);
    }),
  );

  Testing.effect("only defers for a stopped server", () =>
    Effect.gen(function* () {
      const probe = Effect.fn(function* (stdout: string, stderr: string) {
        const fake = ScriptedSpawner.make(() => ({ stdout, stderr, exit: stderr ? 1 : 0 }));
        return yield* discover(Option.none()).pipe(Effect.provide(fake.layer), Effect.result);
      });
      expect(yield* probe("", "Error: rex server is not running\nconnection refused")).toEqual(
        Result.succeed(Option.none<string>()),
      );
      expect(Result.isFailure(yield* probe("", "permission denied"))).toBe(true);
      expect(Result.isFailure(yield* probe("{}", ""))).toBe(true);
    }),
  );
});
