import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Layer, Path } from "effect";
import { Mise, MiseError } from "#mise";
import { describe, expect, test } from "bun:test";
import { failedName, generated, generatedName } from "#help2man";

describe("generated", () => {
  Testing.effect(
    "runs help2man once per file, caches pages and failures (not timeouts), and removes the rest",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const cacheDir = yield* Testing.temporaryDirectory;
        const cached = yield* Testing.writeFile(
          path.join(cacheDir, generatedName("/i/uv/uvx")),
          "cached uvx page",
        );
        yield* Testing.writeFile(path.join(cacheDir, generatedName("/i/old/x")), "stale");

        const runs: (readonly string[])[] = [];
        const mise = Layer.succeed(
          Mise,
          Mise.of({
            run: (_dir, args) => {
              runs.push(args);
              switch (args.at(-1) ?? "") {
                case "/bin/broken": {
                  return Effect.fail(new MiseError({ message: "exited with 255" }));
                }
                case "/bin/slow": {
                  return Effect.fail(new MiseError({ message: "timed out", timedOut: true }));
                }
                default: {
                  return Effect.succeed(`.TH ${String(args.at(-1))}\n`);
                }
              }
            },
          }),
        );

        const run = generated({
          home: "/home",
          cacheDir,
          requests: [
            { name: "bun", path: "/bin/bun", real: "/i/bun/bun", version: "1.4" },
            { name: "bunx", path: "/bin/bunx", real: "/i/bun/bun", version: "1.4" },
            { name: "uvx", path: "/bin/uvx", real: "/i/uv/uvx", version: "0.9" },
            { name: "broken", path: "/bin/broken", real: "/i/broken", version: "1" },
            { name: "broken-alias", path: "/bin/broken-alias", real: "/i/broken", version: "1" },
            { name: "slow", path: "/bin/slow", real: "/i/slow", version: "1" },
          ],
        }).pipe(Effect.provide(mise));
        const { pages, failures } = yield* run;

        const bun = path.join(cacheDir, generatedName("/i/bun/bun"));
        expect([...pages]).toEqual([
          ["bun", bun],
          ["bunx", bun],
          ["uvx", cached],
        ]);
        expect(failures).toEqual([
          { name: "broken", message: "help2man: exited with 255" },
          { name: "broken-alias", message: "help2man: exited with 255" },
          { name: "slow", message: "help2man: timed out" },
        ]);
        expect(
          runs.toSorted((first, second) => (first.at(-1) ?? "").localeCompare(second.at(-1) ?? "")),
        ).toEqual([
          [
            "exec",
            "--",
            "help2man",
            "--no-info",
            "--no-discard-stderr",
            "--version-string=1",
            "/bin/broken",
          ],
          [
            "exec",
            "--",
            "help2man",
            "--no-info",
            "--no-discard-stderr",
            "--version-string=1.4",
            "/bin/bun",
          ],
          [
            "exec",
            "--",
            "help2man",
            "--no-info",
            "--no-discard-stderr",
            "--version-string=1",
            "/bin/slow",
          ],
        ]);
        expect(yield* fs.readFileString(bun)).toBe(".TH /bin/bun\n");
        expect((yield* fs.readDirectory(cacheDir)).toSorted()).toEqual(
          [
            generatedName("/i/bun/bun"),
            generatedName("/i/uv/uvx"),
            failedName("/i/broken"),
          ].toSorted(),
        );

        // A second run reuses the cached failure and retries only what timed out.
        runs.length = 0;
        const again = yield* run;
        expect(again.failures).toEqual([
          {
            name: "broken",
            message: `help2man: exited with 255 (cached in ${path.join(cacheDir, failedName("/i/broken"))})`,
          },
          {
            name: "broken-alias",
            message: `help2man: exited with 255 (cached in ${path.join(cacheDir, failedName("/i/broken"))})`,
          },
          { name: "slow", message: "help2man: timed out" },
        ]);
        expect(runs.map((args) => args.at(-1))).toEqual(["/bin/slow"]);
      }),
  );
});

describe("failedName", () => {
  test("names the cached failure after the file the command resolves to", () => {
    expect(failedName("/i/x/MacOS/X")).toBe("%i%x%MacOS%X.failed");
  });
});

describe("generatedName", () => {
  test("names the cached page after the file the command resolves to", () => {
    expect(generatedName("/i/jq/1.8/jq")).toBe("%i%jq%1.8%jq.1");
  });
});
