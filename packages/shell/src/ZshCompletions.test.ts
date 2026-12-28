import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, HashMap, Layer, Option, Path, Ref } from "effect";
import { Mise, MiseError, inputsFile } from "#Mise";
import { describe, expect, test } from "bun:test";
import { generate, stale, stampsFile } from "#ZshCompletions";
import { collect } from "#CompletionsConfig";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

describe("stale", () => {
  test("removes undeclared completions and leftover temporary files only", () => {
    expect(stale(["_gh", "_old", inputsFile, "_gh.123"], ["gh"])).toEqual(["_old", "_gh.123"]);
  });
});

const printed: Readonly<Record<string, string>> = {
  "gh completion zsh": "#compdef gh\n",
  "fx completion zsh": "# zsh completion for fx\n_fx() {}\ncompdef _fx fx\n",
  ykman: "#compdef ykman\n",
};

type RecordedCall = {
  readonly dir: string;
  readonly method: "where" | "exec";
  readonly argv: readonly string[];
  readonly env: unknown;
};

const makeFakeMise = (
  dir: string,
  tool: string,
  state: {
    readonly bins: Ref.Ref<HashMap.HashMap<string, string>>;
    readonly calls: Ref.Ref<readonly RecordedCall[]>;
  },
) => {
  const record = (call: RecordedCall) => Ref.update(state.calls, (prev) => [...prev, call]);
  return Layer.succeed(
    Mise,
    Mise.of({
      list: () => unimplemented("list"),
      binPaths: () => unimplemented("binPaths"),
      usage: () => unimplemented("usage"),
      which: (_dir, command) =>
        Effect.yieldNow.pipe(
          Effect.andThen(Ref.get(state.bins)),
          Effect.flatMap((map) =>
            Option.match(HashMap.get(map, command), {
              onNone: () =>
                Effect.fail(new MiseError({ message: "not a mise bin", reason: "Exit" })),
              onSome: (bin) => Effect.succeed(`${dir}/bin/${bin}`),
            }),
          ),
        ),
      where: (whereDir, toolName) =>
        Effect.yieldNow.pipe(
          Effect.andThen(
            record({ dir: whereDir, method: "where", argv: [toolName], env: undefined }),
          ),
          Effect.as(tool),
        ),
      exec: (execDir, argv, env) =>
        Effect.yieldNow.pipe(
          Effect.andThen(record({ dir: execDir, method: "exec", argv, env })),
          Effect.andThen(() => {
            const text = printed[argv.join(" ")];
            return text === undefined
              ? Effect.fail(new MiseError({ message: "exited with 1", reason: "Exit" }))
              : Effect.succeed(text);
          }),
        ),
    }),
  );
};

const makeEntries = (declaredIn: string, dir: string) =>
  [
    {
      command: "tk",
      source: { _tag: "Binding", target: "_toolkit" },
      declaredIn,
      dir,
    },
    {
      command: "fd",
      source: { _tag: "Shipped", tool: "fd", file: "*/autocomplete/_fd", format: "autoload" },
      declaredIn,
      dir,
    },
    {
      command: "gcloud",
      source: { _tag: "Shipped", tool: "fd", file: "completion.zsh.inc", format: "bashcompinit" },
      declaredIn,
      dir,
    },
    {
      command: "gh",
      source: { _tag: "Printed", run: ["gh", "completion", "zsh"], format: "autoload" },
      declaredIn,
      dir,
    },
    {
      command: "fx",
      source: { _tag: "Printed", run: ["fx", "completion", "zsh"], format: "sourced" },
      declaredIn,
      dir,
    },
    {
      command: "ykman",
      source: {
        _tag: "Printed",
        run: ["ykman"],
        env: { _YKMAN_COMPLETE: "zsh_source" },
        format: "autoload",
      },
      declaredIn,
      dir,
    },
    {
      command: "broken",
      source: { _tag: "Printed", run: ["broken"], format: "autoload" },
      declaredIn,
      dir,
    },
  ] as const;

describe("generate", () => {
  Testing.effect("tracks and refreshes package-local completions without a tool", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const dir = yield* fs.realPath(yield* Testing.temporaryDirectory);
      const config = path.join(dir, "completions.toml");
      const file = path.join(dir, "files/demo.zsh");
      yield* Testing.writeFile(config, '[commands.demo]\nlocal = "files/demo.zsh"\n');
      const { entries, files } = yield* collect([{ file: config, dir }]);
      expect(files).toEqual([config, file]);
      const outDir = path.join(dir, "out");
      const mise = makeFakeMise(dir, dir, {
        bins: yield* Ref.make(HashMap.empty<string, string>()),
        calls: yield* Ref.make<readonly RecordedCall[]>([]),
      });
      const foreign = yield* Testing.writeFile(path.join(outDir, "notes"), "keep");
      const nested = yield* Testing.writeFile(path.join(outDir, "_private/notes"), "keep");
      yield* Effect.forEach(["first", "second"], (value) =>
        Effect.gen(function* () {
          const text = `#compdef demo\n_values demo ${value}\n`;
          yield* Testing.writeFile(file, text);
          expect(
            yield* generate({ entries, inputs: files, outDir }).pipe(Effect.provide(mise)),
          ).toEqual([]);
          expect(yield* fs.readFileString(path.join(outDir, "_demo"))).toBe(text);
          // Two producers recovering from a torn stamp publish the same
          // bytes as the single clean generation. Neither owns other files.
          yield* Testing.writeFile(path.join(outDir, stampsFile), "{");
          const rebuild = generate({ entries, inputs: files, outDir }).pipe(Effect.provide(mise));
          const retries = yield* Effect.all([rebuild, rebuild], { concurrency: 2 });
          expect(retries).toEqual([[], []]);
          expect(yield* fs.readFileString(path.join(outDir, "_demo"))).toBe(text);
          expect(yield* fs.readFileString(foreign)).toBe("keep");
          expect(yield* fs.readFileString(nested)).toBe("keep");
        }),
      );
    }),
  );

  Testing.effect(
    "writes shipped and generated completions, keeps a failing one's old file, removes undeclared ones, and reruns a command only when it changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const out = path.join(dir, "out");
        const tool = path.join(dir, "install/fd");
        // Declared in a package, resolved in `dir`: mise runs there.
        const declaredIn = path.join(dir, "pkg/completions.toml");
        yield* Testing.writeFile(
          path.join(tool, "fd-v1/autocomplete/_fd"),
          "#compdef fd\n_fd() {}\n",
        );
        yield* Testing.writeFile(
          path.join(tool, "completion.zsh.inc"),
          'autoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n',
        );
        yield* Effect.forEach(["gh", "fx", "ykman-5.9", "ykman-5.10"], (name) =>
          Testing.writeFile(path.join(dir, "bin", name), ""),
        );
        yield* Testing.writeFile(path.join(out, "_broken"), "#compdef broken\nold\n");
        yield* Testing.writeFile(path.join(out, "_gone"), "#compdef gone\n");
        yield* fs.makeDirectory(path.join(out, "_gh.1.1"));
        yield* Testing.writeFile(path.join(out, inputsFile), "/stale/mise.lock\n");

        const bins = yield* Ref.make(
          HashMap.make(["gh", "gh"], ["fx", "fx"], ["ykman", "ykman-5.9"]),
        );
        const calls = yield* Ref.make<readonly RecordedCall[]>([]);
        const mise = makeFakeMise(dir, tool, { bins, calls });
        const run = generate({
          entries: makeEntries(declaredIn, dir),
          inputs: ["/some/mise.lock"],
          outDir: out,
        }).pipe(Effect.provide(mise));
        const failures = yield* run;

        expect(failures.map((failure) => failure.message)).toEqual(["broken: exited with 1"]);
        expect((yield* fs.readDirectory(out)).toSorted()).toEqual([
          stampsFile,
          "_broken",
          "_fd",
          "_fx",
          "_gcloud",
          "_gh",
          "_gh.1.1",
          "_tk",
          "_ykman",
        ]);
        expect(yield* fs.readFileString(path.join(out, "_fd"))).toBe("#compdef fd\n_fd() {}\n");
        expect(yield* fs.readFileString(path.join(out, "_tk"))).toBe(
          '#compdef tk\n_toolkit "$@"\n',
        );
        expect(yield* fs.readFileString(path.join(out, "_gcloud"))).toBe(
          '#compdef gcloud\nautoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n[[ $_comps[gcloud] != _gcloud ]] && eval "$_comps[gcloud]"\n',
        );
        expect(yield* fs.readFileString(path.join(out, "_fx"))).toBe(
          '#compdef fx\n_fx() {}\ncompdef _fx fx\n_fx "$@"\n',
        );
        expect(yield* fs.readFileString(path.join(out, "_ykman"))).toBe("#compdef ykman\n");
        expect(yield* fs.readFileString(path.join(out, "_broken"))).toBe("#compdef broken\nold\n");
        expect(yield* fs.exists(path.join(out, inputsFile))).toBe(false);
        const firstCalls = yield* Ref.get(calls);
        expect(firstCalls).toContainEqual({
          dir,
          method: "exec",
          argv: ["ykman"],
          env: { _YKMAN_COMPLETE: "zsh_source" },
        });
        expect(firstCalls).toContainEqual({ dir, method: "where", argv: ["fd"], env: undefined });

        // Nothing changed: only what has no stamp (the failure) runs again.
        yield* Ref.set(calls, []);
        yield* run;
        expect((yield* Ref.get(calls)).filter((call) => call.method === "exec")).toEqual([
          { dir, method: "exec", argv: ["broken"], env: undefined },
        ]);

        // A new ykman resolves to a new file, so it runs again.
        yield* Ref.update(bins, (map) => HashMap.set(map, "ykman", "ykman-5.10"));
        yield* Ref.set(calls, []);
        yield* run;
        const thirdCalls = yield* Ref.get(calls);
        expect(thirdCalls).toContainEqual({
          dir,
          method: "exec",
          argv: ["ykman"],
          env: { _YKMAN_COMPLETE: "zsh_source" },
        });
        expect(thirdCalls).not.toContainEqual(
          expect.objectContaining({ argv: ["gh", "completion", "zsh"] }),
        );

        // When all entries succeed, .inputs is written.
        const cleanFailures = yield* generate({
          entries: [makeEntries(declaredIn, dir)[2]],
          inputs: ["/some/mise.lock"],
          outDir: out,
        }).pipe(Effect.provide(mise));
        expect(cleanFailures).toEqual([]);
        expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/some/mise.lock\n");
      }),
  );
});
