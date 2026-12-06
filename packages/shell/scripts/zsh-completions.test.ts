import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, HashMap, Layer, Option, Path, Ref, Result } from "effect";
import { Mise, MiseError, inputsFile } from "#mise";
import { describe, expect, test } from "bun:test";
import { generate, normalize, stale, stampsFile } from "#zsh-completions";
import type { Format } from "#zsh-completions";

const unimplemented = (method: string) =>
  Effect.fail(new MiseError({ message: `unexpected ${method}`, reason: "Exit" }));

type NormalizeCase = {
  readonly name: string;
  readonly text: string;
  readonly command: string;
  readonly format?: Format;
  readonly expected: string;
};

describe("normalize", () => {
  test.each<NormalizeCase>([
    {
      name: "drops leading blank and comment lines and ends with a newline",
      text: "\n# pip zsh completion start\n#compdef -P pip[0-9.]#\n__pip",
      command: "pip",
      expected: "#compdef -P pip[0-9.]#\n__pip\n",
    },
    {
      name: "adds the header and calls a sourced script's function",
      text: "# zsh completion for fx\n_fx() {}\ncompdef _fx fx\n",
      command: "fx",
      format: "sourced",
      expected: '#compdef fx\n_fx() {}\ncompdef _fx fx\n_fx "$@"\n',
    },
    {
      name: "keeps a #compdef the script prints instead of adding a header",
      text: "#compdef fx\n_fx() {}\n",
      command: "fx",
      format: "sourced",
      expected: "#compdef fx\n_fx() {}\n",
    },
    {
      name: "adds the header and dispatches a bashcompinit script's registered completion",
      text: 'autoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n',
      command: "gcloud",
      format: "bashcompinit",
      expected:
        '#compdef gcloud\nautoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n[[ $_comps[gcloud] != _gcloud ]] && eval "$_comps[gcloud]"\n',
    },
  ])("$name", ({ text, command, format, expected }) => {
    expect(normalize(text, command, format)).toEqual(Result.succeed(expected));
  });

  test.each<NormalizeCase>([
    {
      name: "a sourced script without the command's function",
      text: "# zsh completion for fx\nother() {}\n",
      command: "fx",
      format: "sourced",
      expected: "not an autoloadable completion: a sourced script must define _fx",
    },
    {
      name: "a bashcompinit script that doesn't register the command",
      text: "autoload -U +X bashcompinit && bashcompinit\ncomplete -F _py gsutil\n",
      command: "gcloud",
      format: "bashcompinit",
      expected:
        "not an autoloadable completion: a bashcompinit script must call complete for gcloud",
    },
    {
      name: "a bashcompinit script with a shebang",
      text: "#!/usr/bin/env zsh\ncomplete -F _py gcloud\n",
      command: "gcloud",
      format: "bashcompinit",
      expected: "not an autoloadable completion: script starts with a shebang",
    },
    {
      name: "a comment-only header without #compdef",
      text: "# zsh completion for fx\n_fx() {}\n",
      command: "fx",
      expected: 'not an autoloadable completion: it starts "_fx() {}", not #compdef',
    },
    {
      name: "a script meant to be sourced",
      text: "#!/usr/bin/env zsh\ncompinit\n",
      command: "fx",
      expected: 'not an autoloadable completion: it starts "#!/usr/bin/env zsh", not #compdef',
    },
  ])("rejects $name", ({ text, command, format, expected }) => {
    const result = normalize(text, command, format);
    expect(Result.isFailure(result) && result.failure.message).toBe(expected);
  });
});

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

const makeEntries = (declaredIn: string) =>
  [
    {
      command: "fd",
      source: { _tag: "Shipped", tool: "fd", file: "*/autocomplete/_fd", format: "autoload" },
      declaredIn,
    },
    {
      command: "gcloud",
      source: { _tag: "Shipped", tool: "fd", file: "completion.zsh.inc", format: "bashcompinit" },
      declaredIn,
    },
    {
      command: "gh",
      source: { _tag: "Printed", run: ["gh", "completion", "zsh"], format: "autoload" },
      declaredIn,
    },
    {
      command: "fx",
      source: { _tag: "Printed", run: ["fx", "completion", "zsh"], format: "sourced" },
      declaredIn,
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
    },
    {
      command: "broken",
      source: { _tag: "Printed", run: ["broken"], format: "autoload" },
      declaredIn,
    },
  ] as const;

describe("generate", () => {
  Testing.effect(
    "writes shipped and generated completions, keeps a failing one's old file, removes undeclared ones, and reruns a command only when it changes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* Testing.temporaryDirectory;
        const out = path.join(dir, "out");
        const tool = path.join(dir, "install/fd");
        const declaredIn = path.join(dir, "completions.toml");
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
        yield* Testing.writeFile(path.join(out, inputsFile), "/stale/mise.lock\n");

        const bins = yield* Ref.make(
          HashMap.make(["gh", "gh"], ["fx", "fx"], ["ykman", "ykman-5.9"]),
        );
        const calls = yield* Ref.make<readonly RecordedCall[]>([]);
        const mise = makeFakeMise(dir, tool, { bins, calls });
        const run = generate({
          entries: makeEntries(declaredIn),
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
          "_ykman",
        ]);
        expect(yield* fs.readFileString(path.join(out, "_fd"))).toBe("#compdef fd\n_fd() {}\n");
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
          entries: [makeEntries(declaredIn)[2]],
          inputs: ["/some/mise.lock"],
          outDir: out,
        }).pipe(Effect.provide(mise));
        expect(cleanFailures).toEqual([]);
        expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/some/mise.lock\n");
      }),
  );
});
