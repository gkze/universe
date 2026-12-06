import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, HashSet, Layer, Path, Ref } from "effect";
import { Mise, MiseError } from "#mise";
import { commandsOf, pagesOf, tools } from "#man-page-sources";
import { describe, expect } from "bun:test";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

describe("pagesOf", () => {
  Testing.effect(
    "keeps the pages named after the tool's commands, preferring a tree page to a loose copy",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* Testing.temporaryDirectory;
        const page = ".TH RG 1\n";
        yield* Testing.writeFile(path.join(root, "bin/rg"), "\u007FELF");
        yield* Testing.writeFile(path.join(root, "bin/rg-1.2"), "\u007FELF");
        yield* Testing.writeFile(path.join(root, "share/man/man1/rg.1"), page);
        yield* Testing.writeFile(path.join(root, "doc/rg.1"), page);
        yield* Testing.writeFile(path.join(root, "doc/rg-config.5"), page);
        yield* Testing.writeFile(path.join(root, "doc/rgx.5"), page);
        yield* Testing.writeFile(path.join(root, "share/man/man1/kinit.1"), "");
        yield* Testing.writeFile(path.join(root, "node_modules/x/man/man1/rg.1"), "");
        yield* fs.makeDirectory(path.join(root, "rg-2.1"));

        yield* Testing.writeFile(path.join(root, "man/eza_colors.5"), page);
        const pages = yield* pagesOf({
          tool: { name: "rg", version: "1", installPath: root, binDirs: [path.join(root, "bin")] },
          own: ["rg", "rg-1.2"],
          all: HashSet.make("rg", "rg-1.2", "eza"),
        });
        expect(pages.toSorted((first, second) => first.key.localeCompare(second.key))).toEqual([
          { key: "man1/rg.1", target: path.join(root, "share/man/man1/rg.1"), own: true },
          { key: "man5/eza_colors.5", target: path.join(root, "man/eza_colors.5"), own: false },
          { key: "man5/rg-config.5", target: path.join(root, "doc/rg-config.5"), own: true },
        ]);
      }),
  );
});

describe("tools", () => {
  Testing.effect("reads mise's selected installs and their bin directories", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<readonly { readonly method: string; readonly dir: string }[]>(
        [],
      );
      const record = (method: string, dir: string) =>
        Ref.update(calls, (prev) => [...prev, { method, dir }]);
      const mise = Layer.succeed(
        Mise,
        Mise.of({
          list: (dir) =>
            record("list", dir).pipe(
              Effect.as(
                JSON.stringify({
                  zed: [{ version: "1", install_path: "/i/zed/1", installed: true }],
                  gone: [{ version: "1", install_path: "/i/gone/1", installed: false }],
                  "conda:git": [{ version: "2", install_path: "/i/conda-git/2", installed: true }],
                }),
              ),
            ),
          binPaths: (dir) =>
            record("binPaths", dir).pipe(Effect.as(["/i/conda-git/2/.mise-bins", "/i/zed/1/bin"])),
          where: () => unimplemented("where"),
          which: () => unimplemented("which"),
          exec: () => unimplemented("exec"),
          usage: () => unimplemented("usage"),
        }),
      );
      expect(yield* tools("/home").pipe(Effect.provide(mise))).toEqual([
        {
          name: "conda:git",
          version: "2",
          installPath: "/i/conda-git/2",
          binDirs: ["/i/conda-git/2/.mise-bins"],
        },
        { name: "zed", version: "1", installPath: "/i/zed/1", binDirs: ["/i/zed/1/bin"] },
      ]);
      expect(yield* Ref.get(calls)).toEqual([
        { method: "list", dir: "/home" },
        { method: "binPaths", dir: "/home" },
      ]);
    }),
  );
});

describe("commandsOf", () => {
  Testing.effect("lists the executables in the bin directories, not scripts kept beside them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const bin = path.join(root, "bin");
      const program = yield* Testing.writeFile(path.join(bin, "gawk"), "");
      yield* fs.chmod(program, 0o755);
      yield* fs.symlink(program, path.join(bin, "awk"));
      const installer = yield* Testing.writeFile(path.join(bin, "install.sh"), "");
      yield* fs.chmod(installer, 0o755);
      yield* Testing.writeFile(path.join(bin, "README"), "");

      const commands = yield* commandsOf({
        name: "gawk",
        version: "5",
        installPath: root,
        binDirs: [bin],
      });
      expect(commands.toSorted((first, second) => first.name.localeCompare(second.name))).toEqual([
        { name: "awk", path: path.join(bin, "awk"), real: program },
        { name: "gawk", path: program, real: program },
      ]);
    }),
  );
});
