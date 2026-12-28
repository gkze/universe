import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, HashMap, Layer, Path, Ref, Result } from "effect";
import { Mise, MiseError } from "#Mise";
import { describe, expect, test } from "bun:test";
import { failedName, generated, generatedName } from "#Help2man";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

const responses: Readonly<Record<string, Effect.Effect<string, MiseError>>> = {
  "/bin/broken": Effect.fail(new MiseError({ message: "exited with 255", reason: "Exit" })),
  "/bin/slow": Effect.fail(new MiseError({ message: "timed out", reason: "Timeout" })),
};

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
        const staging = `${generatedName("/i/bun/bun")}.1.1`;
        const pending = yield* Testing.writeFile(
          path.join(cacheDir, staging, "replacement"),
          "pending",
        );

        const notes = yield* Testing.writeFile(path.join(cacheDir, "notes.1"), "mine");
        yield* fs.symlink(notes, path.join(cacheDir, "%linked.1"));
        yield* Testing.writeFile(path.join(cacheDir, failedName("/i/old/x")), "stale");
        const runs = yield* Ref.make<readonly (readonly string[])[]>([]);
        const mise = Layer.succeed(
          Mise,
          Mise.of({
            list: () => unimplemented("list"),
            binPaths: () => unimplemented("binPaths"),
            where: () => unimplemented("where"),
            which: () => unimplemented("which"),
            usage: () => unimplemented("usage"),
            exec: (_dir, argv) =>
              Ref.update(runs, (prev) => [...prev, argv]).pipe(
                Effect.andThen(() => {
                  const target = argv.at(-1) ?? "";
                  return responses[target] ?? Effect.succeed(`.TH ${target}\n`);
                }),
              ),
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
        // A PID outside the local PID range simulates an exited writer.
        const abandoned = path.join(cacheDir, ".effected-stage.2147483647.-a1");
        const interrupt = Effect.gen(function* () {
          yield* fs.writeFileString(abandoned, "partial");
          const info = yield* fs.lstat(abandoned);
          const ino = yield* Effect.fromOption(info.ino);
          yield* fs.link(abandoned, `${abandoned}.owned.${info.dev}.${ino}`);
        });
        yield* interrupt;
        const { pages, failures } = yield* run;
        expect(yield* fs.exists(abandoned)).toBe(false);

        expect(yield* fs.readFileString(notes)).toBe("mine");
        const parent = yield* Testing.temporaryDirectory;
        const linked = path.join(parent, "cache");
        yield* fs.symlink(cacheDir, linked);
        const redirected = yield* Effect.result(
          generated({ home: "/home", cacheDir: linked, requests: [] }).pipe(Effect.provide(mise)),
        );
        expect(Result.isFailure(redirected)).toBe(true);
        const bun = path.join(cacheDir, generatedName("/i/bun/bun"));
        expect(
          HashMap.toEntries(pages).toSorted(([first], [second]) => first.localeCompare(second)),
        ).toEqual([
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
          (yield* Ref.get(runs)).toSorted((first, second) =>
            (first.at(-1) ?? "").localeCompare(second.at(-1) ?? ""),
          ),
        ).toEqual([
          ["help2man", "--no-info", "--no-discard-stderr", "--version-string=1", "/bin/broken"],
          ["help2man", "--no-info", "--no-discard-stderr", "--version-string=1.4", "/bin/bun"],
          ["help2man", "--no-info", "--no-discard-stderr", "--version-string=1", "/bin/slow"],
        ]);
        expect(yield* fs.readFileString(bun)).toBe(".TH /bin/bun\n");
        expect(yield* fs.readFileString(pending)).toBe("pending");
        expect((yield* fs.readDirectory(cacheDir)).toSorted()).toEqual(
          [
            "notes.1",
            "%linked.1",
            staging,
            generatedName("/i/bun/bun"),
            generatedName("/i/uv/uvx"),
            failedName("/i/broken"),
          ].toSorted(),
        );

        // A second run reuses the cached failure and retries only what timed
        // out.
        yield* Ref.set(runs, []);
        yield* interrupt;
        const again = yield* run;
        expect(yield* fs.exists(abandoned)).toBe(false);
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
        expect((yield* Ref.get(runs)).map((argv) => argv.at(-1))).toEqual(["/bin/slow"]);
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
