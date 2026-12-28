import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, FileSystem, HashMap, Layer, Option, Path, Result } from "effect";
import { Mise, MiseError, inputsFile } from "#Mise";
import { describe, expect } from "bun:test";
import { generate, write } from "#ManPages";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

const refused = (outDir: string) =>
  write({ outDir, pages: HashMap.empty(), inputs: Option.none() }).pipe(
    Effect.result,
    Effect.map(Result.isFailure),
  );

describe("write", () => {
  Testing.effect("rejects noncanonical page keys before staging", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const outDir = path.join(dir, "man");
      yield* Effect.forEach(["man1/foo.5", "../man/man1/foo.1", "man1extra/foo.1"], (key) =>
        Effect.gen(function* () {
          const pages = HashMap.make([key, { target: "foo" }]);
          const result = yield* Effect.result(write({ outDir, pages, inputs: Option.none() }));
          expect(Result.isFailure(result)).toBe(true);
        }),
      );
      expect(yield* fs.readDirectory(dir)).toEqual([]);
    }),
  );

  Testing.effect("rejects foreign links, redirected versions and linked ancestors", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const victim = path.join(dir, "keep");
      const sentinel = yield* Testing.writeFile(path.join(victim, inputsFile), "mine");
      const version = path.join(dir, "man.a.b");
      yield* fs.symlink(victim, version);
      yield* fs.symlink(victim, path.join(dir, "foreign"));
      yield* fs.symlink("man.a.b", path.join(dir, "man"));
      expect(yield* refused(path.join(dir, "foreign"))).toBe(true);
      expect(yield* refused(path.join(dir, "man"))).toBe(true);
      expect(yield* refused(path.join(version, "nested/man"))).toBe(true);
      const foreignTree = path.join(dir, "foreignTree");
      yield* fs.makeDirectory(foreignTree);
      yield* fs.symlink(victim, path.join(foreignTree, "man1"));
      expect(yield* refused(foreignTree)).toBe(true);
      expect(yield* fs.readDirectory(victim)).toEqual([inputsFile]);
      expect(yield* fs.readFileString(sentinel)).toBe("mine");
    }),
  );

  Testing.effect("preserves regular files in foreign and versioned trees", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const job = {
        outDir: path.join(dir, "man"),
        pages: HashMap.empty<string, { readonly target: string }>(),
        inputs: Option.none(),
      };
      yield* write(job);
      const sentinel = yield* Testing.writeFile(path.join(job.outDir, "man1/old.1"), "mine");
      expect(yield* refused(job.outDir)).toBe(true);
      expect(yield* fs.readFileString(sentinel)).toBe("mine");
      const foreignTree = path.join(dir, "foreignTree");
      const notes = yield* Testing.writeFile(path.join(foreignTree, "notes"), "keep");
      expect(yield* refused(foreignTree)).toBe(true);
      expect(yield* fs.readFileString(notes)).toBe("keep");
    }),
  );

  Testing.effect("refuses a real directory even when it looks like generated pages", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "man");
      const link = path.join(out, "man1/old.1");
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink("keep", link);
      expect(yield* refused(out)).toBe(true);
      expect(yield* fs.readLink(link)).toBe("keep");
      expect(yield* fs.readDirectory(dir)).toEqual(["man"]);
    }),
  );

  Testing.effect("atomically replaces an existing symlink and removes the previous version", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "man");
      const first = yield* Testing.writeFile(path.join(dir, "install/rg.1"), "rg page");
      const second = yield* Testing.writeFile(path.join(dir, "install/fd.1"), "fd page");

      yield* write({
        pages: HashMap.make(["man1/rg.1", { target: first }]),
        inputs: Option.some(["/first/mise.lock"]),
        outDir: out,
      });
      const firstVersion = yield* fs.readLink(out);

      yield* write({
        pages: HashMap.make(["man1/fd.1", { target: second }]),
        inputs: Option.some(["/second/mise.lock"]),
        outDir: out,
      });
      const secondVersion = yield* fs.readLink(out);

      expect(secondVersion).not.toBe(firstVersion);
      expect(yield* fs.exists(path.join(dir, firstVersion))).toBe(false);
      expect(yield* fs.readDirectory(path.join(out, "man1"))).toEqual(["fd.1"]);
      expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/second/mise.lock\n");
      expect((yield* fs.readDirectory(dir)).toSorted()).toEqual(["install", "man", secondVersion]);
    }),
  );

  Testing.effect("omits .inputs when inputs are withheld due to generation failures", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const out = path.join(dir, "man");
      const target = yield* Testing.writeFile(path.join(dir, "install/rg.1"), "rg page");

      yield* write({
        pages: HashMap.make(["man1/rg.1", { target }]),
        inputs: Option.none(),
        outDir: out,
      });

      expect(yield* fs.exists(path.join(out, inputsFile))).toBe(false);
      expect(yield* fs.readDirectory(out)).toEqual(["man1"]);
    }),
  );

  Testing.effect("cleans up the staging directory when creating outDir fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* Testing.temporaryDirectory;
      const blocker = yield* Testing.writeFile(path.join(dir, "not-a-dir"), "file");
      const out = path.join(blocker, "man");

      const outcome = yield* Effect.result(
        write({
          pages: HashMap.empty(),
          inputs: Option.some([]),
          outDir: out,
        }),
      );

      expect(Result.isFailure(outcome)).toBe(true);
      expect(yield* fs.readDirectory(dir)).toEqual(["not-a-dir"]);
    }),
  );
});

describe("generate", () => {
  Testing.effect(
    "combines shipped pages, aliases, help2man, parent fallbacks, and mise's page",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* Testing.temporaryDirectory;
        const config = path.join(root, "config");
        const outDir = path.join(root, "out/man");
        const cacheDir = path.join(root, "out/man-generated");
        yield* fs.makeDirectory(path.join(config, "conf.d"), { recursive: true });

        // Tool 1: git with shipped page, symlink alias, and a helper falling
        // back to parent page
        const gitRoot = path.join(root, "installs/git");
        const gitBin = yield* Testing.writeFile(path.join(gitRoot, "bin/git"), "");
        yield* fs.chmod(gitBin, 0o755);
        yield* fs.symlink(gitBin, path.join(gitRoot, "bin/g"));
        const helperBin = yield* Testing.writeFile(path.join(gitRoot, "bin/git-helper"), "");
        yield* fs.chmod(helperBin, 0o755);
        yield* Testing.writeFile(path.join(gitRoot, "share/man/man1/git.1"), ".TH GIT 1\n");

        // Tool 2: jq with no shipped page -> generated via help2man
        const jqRoot = path.join(root, "installs/jq");
        const jqBin = yield* Testing.writeFile(path.join(jqRoot, "bin/jq"), "");
        yield* fs.chmod(jqBin, 0o755);

        // Mise binary on PATH
        const miseBinDir = path.join(root, "local/bin");
        const miseBin = yield* Testing.writeFile(path.join(miseBinDir, "mise"), "");
        yield* fs.chmod(miseBin, 0o755);

        const mise = Layer.succeed(
          Mise,
          Mise.of({
            list: () =>
              Effect.succeed(
                JSON.stringify({
                  git: [{ version: "2.49", install_path: gitRoot, installed: true }],
                  jq: [{ version: "1.8", install_path: jqRoot, installed: true }],
                }),
              ),
            binPaths: () => Effect.succeed([path.join(gitRoot, "bin"), path.join(jqRoot, "bin")]),
            where: () => unimplemented("where"),
            which: () => unimplemented("which"),
            usage: () => Effect.succeed('bin "mise"\n'),
            exec: (_dir, argv) => {
              if (argv[0] === "usage") {
                const outFile = argv[6] ?? "";
                return fs.writeFileString(outFile, ".TH MISE 1\n").pipe(
                  Effect.as(""),
                  Effect.provideService(FileSystem.FileSystem, fs),
                  Effect.mapError(
                    (error) => new MiseError({ message: error.message, reason: "Exit" }),
                  ),
                );
              }
              const target = argv.at(-1) ?? "";
              return target === helperBin
                ? Effect.fail(new MiseError({ message: "no help", reason: "Exit" }))
                : Effect.succeed(`.TH ${path.basename(target).toUpperCase()} 1\n`);
            },
          }),
        );

        const pathConfig = ConfigProvider.layer(ConfigProvider.fromEnvRecord({ PATH: miseBinDir }));
        const result = yield* generate({ home: root, configDir: config, outDir, cacheDir }).pipe(
          Effect.provide(Layer.merge(mise, pathConfig)),
        );

        expect(result.missing).toEqual([]);
        expect(result.messages).toEqual([]);
        expect(result.summary).toBe(`4 pages for 2 tools in ${outDir} (1 from help2man)`);
        expect((yield* fs.readDirectory(path.join(outDir, "man1"))).toSorted()).toEqual([
          "g.1",
          "git-helper.1",
          "git.1",
          "jq.1",
        ]);
        expect(yield* fs.readFileString(path.join(outDir, inputsFile))).toBe(
          `${path.join(config, "conf.d")}\n${miseBin}\n`,
        );
        expect(yield* fs.readFileString(path.join(root, "local/share/man/man1/mise.1"))).toBe(
          ".TH MISE 1\n",
        );
      }),
  );
});
