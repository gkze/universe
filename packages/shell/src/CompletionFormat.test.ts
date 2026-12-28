import { binding, normalize } from "#CompletionFormat";
import { describe, expect, test } from "bun:test";
import type { Format } from "#CompletionFormat";
import { Result } from "effect";

test("a binding cannot invoke itself", () => {
  expect(Result.isFailure(binding("tk", "_tk"))).toBe(true);
});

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
      name: "dispatches the registered function even with a multi-command header",
      text: "#compdef pnpm alias\n_pnpm_completion() {}\ncompdef _pnpm_completion pnpm alias\n",
      command: "pnpm",
      format: "sourced",
      expected:
        '#compdef pnpm alias\n_pnpm_completion() {}\ncompdef _pnpm_completion pnpm alias\n_pnpm_completion "$@"\n',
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
      text: "# zsh completion for fx\nother() {}\ncompdef _fx fx\n",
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
