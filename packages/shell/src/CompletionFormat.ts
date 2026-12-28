import { CompletionsError } from "#CompletionsConfig";
import { Result } from "effect";

const terminated = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);
const literal = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);
const quoteLine = (line: string): string =>
  `"${line.replaceAll("\\", String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;

/** How a completion script expects to be loaded by zsh. */
export type Format = "autoload" | "sourced" | "bashcompinit";

const invalid = (reason: string) =>
  Result.fail(new CompletionsError({ message: `not an autoloadable completion: ${reason}` }));

/** A separate header lets compinit register short names before first use.
 * @param command - The executable to complete.
 * @param target - An existing Zsh completion function.
 * @returns An autoloadable file delegating to the target.
 */
export const binding = (command: string, target: string): Result.Result<string, CompletionsError> =>
  target === `_${command}`
    ? invalid(`recursive binding for ${command}`)
    : Result.succeed(`#compdef ${command}\n${target} "$@"\n`);

const sourced = (text: string, command: string) => {
  const registration = new RegExp(
    `^[ \\t]*compdef[ \\t]+(_[\\w.-]+)[ \\t]+${literal(command)}(?:[ \\t]|$)`,
    "mu",
  );
  const target = registration.exec(text)?.[1];
  if (target === undefined) {
    return invalid(`missing compdef for ${command}`);
  }
  const definition = new RegExp(`^[ \\t]*${literal(target)}[ \\t]*\\(\\)`, "mu");
  return definition.test(text)
    ? Result.succeed(`${terminated(text)}${target} "$@"\n`)
    : invalid(`a sourced script must define ${target}`);
};

const bashcompinit = (script: string, command: string) => {
  const complete = new RegExp(`^[ \\t]*complete\\b[^\\n]*\\b${literal(command)}\\b`, "mu");
  return complete.test(script)
    ? Result.succeed(
        `${terminated(script)}[[ $_comps[${command}] != _${command} ]] && eval "$_comps[${command}]"\n`,
      )
    : invalid(`a bashcompinit script must call complete for ${command}`);
};

/**
 * Make a completion autoloadable: drop leading blank/comment lines before
 * `#compdef`, or wrap a `sourced` / `bashcompinit` script with `#compdef` and
 * a first-Tab dispatch. Reject scripts that don't match or open with `#!`.
 * @param text - The completion as the tool printed or shipped it.
 * @param command - The command the file completes, whose function is `_<command>`.
 * @param format - How the script expects to be loaded.
 * @returns The completion, ready to write as `_<command>`.
 */
export const normalize = (
  text: string,
  command: string,
  format: Format = "autoload",
): Result.Result<string, CompletionsError> => {
  const trimmed = text.replace(/^(?:[ \t]*(?:#(?!compdef|!)[^\n]*)?\n)*/u, "");
  const header = trimmed.startsWith("#compdef");
  if (format === "autoload") {
    return header
      ? Result.succeed(terminated(trimmed))
      : invalid(`it starts ${quoteLine(trimmed.split("\n", 1)[0] ?? "")}, not #compdef`);
  }
  if (trimmed.startsWith("#!")) {
    return invalid("script starts with a shebang");
  }
  const script = header ? trimmed : `#compdef ${command}\n${trimmed}`;
  return format === "sourced" ? sourced(script, command) : bashcompinit(script, command);
};
