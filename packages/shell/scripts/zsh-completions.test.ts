import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Layer, Path, Result } from "effect";
import { Mise, MiseError, inputsFile } from "#mise";
import { describe, expect, test } from "bun:test";
import { generate, normalize, stale, stampsFile } from "#zsh-completions";

describe("normalize", () => {
  test("drops leading blank and comment lines and ends with a newline", () => {
    expect(normalize("\n# pip zsh completion start\n#compdef -P pip[0-9.]#\n__pip", "pip")).toEqual(
      Result.succeed("#compdef -P pip[0-9.]#\n__pip\n"),
    );
  });

  test("adds the header and calls a sourced script's function", () => {
    expect(
      normalize("# zsh completion for fx\n_fx() {}\ncompdef _fx fx\n", "fx", "sourced"),
    ).toEqual(Result.succeed('#compdef fx\n_fx() {}\ncompdef _fx fx\n_fx "$@"\n'));
  });

  test("keeps a #compdef the script prints instead of adding a header", () => {
    expect(normalize("#compdef fx\n_fx() {}\n", "fx", "sourced")).toEqual(
      Result.succeed("#compdef fx\n_fx() {}\n"),
    );
  });

  test("rejects a sourced script that doesn't define the command's function", () => {
    const result = normalize("# zsh completion for fx\nother() {}\n", "fx", "sourced");
    expect(Result.isFailure(result) && result.failure.message).toBe(
      "not an autoloadable completion: a sourced script must define _fx",
    );
  });

  test("adds the header and dispatches a bashcompinit script's registered completion", () => {
    expect(
      normalize(
        'autoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n',
        "gcloud",
        "bashcompinit",
      ),
    ).toEqual(
      Result.succeed(
        '#compdef gcloud\nautoload -U +X bashcompinit && bashcompinit\ncomplete -F _py "gcloud"\n[[ $_comps[gcloud] != _gcloud ]] && eval "$_comps[gcloud]"\n',
      ),
    );
  });

  test("rejects a bashcompinit script that doesn't register the command", () => {
    const result = normalize(
      "autoload -U +X bashcompinit && bashcompinit\ncomplete -F _py gsutil\n",
      "gcloud",
      "bashcompinit",
    );
    expect(Result.isFailure(result) && result.failure.message).toBe(
      "not an autoloadable completion: a bashcompinit script must call complete for gcloud",
    );
  });

  test("rejects a bashcompinit script with a shebang", () => {
    const result = normalize(
      "#!/usr/bin/env zsh\ncomplete -F _py gcloud\n",
      "gcloud",
      "bashcompinit",
    );
    expect(Result.isFailure(result) && result.failure.message).toBe(
      "not an autoloadable completion: script starts with a shebang",
    );
  });

  test.each([
    ["a comment-only header without #compdef", "# zsh completion for fx\n_fx() {}\n"],
    ["a script meant to be sourced", "#!/usr/bin/env zsh\ncompinit\n"],
  ])("rejects %s", (_name, text) => {
    const result = normalize(text, "fx");
    expect(Result.isFailure(result) && result.failure.message).toStartWith(
      "not an autoloadable completion",
    );
  });
});

describe("stale", () => {
  test("removes undeclared completions and leftover temporary files only", () => {
    expect(stale(["_gh", "_old", inputsFile, "_gh.123"], ["gh"])).toEqual(["_old", "_gh.123"]);
  });
});

/** What each command prints through the fake `mise exec`; any other fails. */
const printed: Readonly<Record<string, string>> = {
  "gh completion zsh": "#compdef gh\n",
  "fx completion zsh": "# zsh completion for fx\n_fx() {}\ncompdef _fx fx\n",
  ykman: "#compdef ykman\n",
};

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

        // Where `mise which` resolves each command; `broken` isn't a mise tool's.
        const bins = new Map([
          ["gh", "gh"],
          ["fx", "fx"],
          ["ykman", "ykman-5.9"],
        ]);
        const calls: {
          readonly where: string;
          readonly subcommand: string | undefined;
          readonly argv: readonly string[];
          readonly env: unknown;
        }[] = [];
        const mise = Layer.succeed(
          Mise,
          Mise.of({
            run: (where, [subcommand, operand, ...rest], env) =>
              // Yield like a real subprocess would, so the entries interleave.
              Effect.yieldNow.pipe(
                Effect.andThen(() => {
                  const bin = bins.get(operand ?? "");
                  if (subcommand === "which") {
                    return bin === undefined
                      ? Effect.fail(new MiseError({ message: "not a mise bin" }))
                      : Effect.succeed(`${path.join(dir, "bin", bin)}\n`);
                  }
                  calls.push({ where, subcommand, argv: rest, env });
                  const text = subcommand === "where" ? `${tool}\n` : printed[rest.join(" ")];
                  return text === undefined
                    ? Effect.fail(new MiseError({ message: "exited with 1" }))
                    : Effect.succeed(text);
                }),
              ),
          }),
        );

        const run = generate({
          entries: [
            { command: "fd", source: { tool: "fd", file: "*/autocomplete/_fd" }, declaredIn },
            {
              command: "gcloud",
              source: { tool: "fd", file: "completion.zsh.inc", bashcompinit: true },
              declaredIn,
            },
            { command: "gh", source: { run: ["gh", "completion", "zsh"] }, declaredIn },
            {
              command: "fx",
              source: { run: ["fx", "completion", "zsh"], sourced: true },
              declaredIn,
            },
            {
              command: "ykman",
              source: { run: ["ykman"], env: { _YKMAN_COMPLETE: "zsh_source" } },
              declaredIn,
            },
            { command: "broken", source: { run: ["broken"] }, declaredIn },
          ],
          inputs: ["/some/mise.lock"],
          outDir: out,
        }).pipe(Effect.provide(mise));
        const failures = yield* run;

        expect(failures.map((failure) => failure.message)).toEqual(["broken: exited with 1"]);
        const names = yield* fs.readDirectory(out);
        expect(names.toSorted()).toEqual([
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
        expect(calls).toContainEqual({
          where: dir,
          subcommand: "exec",
          argv: ["ykman"],
          env: { _YKMAN_COMPLETE: "zsh_source" },
        });
        expect(calls).toContainEqual({ where: dir, subcommand: "where", argv: [], env: undefined });

        // Nothing changed: only what has no stamp (the failure) runs again.
        calls.length = 0;
        yield* run;
        expect(calls.filter((call) => call.subcommand === "exec")).toEqual([
          { where: dir, subcommand: "exec", argv: ["broken"], env: undefined },
        ]);

        // A new ykman resolves to a new file, so it runs again.
        bins.set("ykman", "ykman-5.10");
        calls.length = 0;
        yield* run;
        expect(calls).toContainEqual({
          where: dir,
          subcommand: "exec",
          argv: ["ykman"],
          env: { _YKMAN_COMPLETE: "zsh_source" },
        });
        expect(calls).not.toContainEqual(
          expect.objectContaining({ argv: ["gh", "completion", "zsh"] }),
        );

        // When all entries succeed, .inputs is written.
        const cleanFailures = yield* generate({
          entries: [{ command: "gh", source: { run: ["gh", "completion", "zsh"] }, declaredIn }],
          inputs: ["/some/mise.lock"],
          outDir: out,
        }).pipe(Effect.provide(mise));
        expect(cleanFailures).toEqual([]);
        expect(yield* fs.readFileString(path.join(out, inputsFile))).toBe("/some/mise.lock\n");
      }),
  );
});
