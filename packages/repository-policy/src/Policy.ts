import { Array, Config, Console, Data, Effect, FileSystem, Path } from "effect";
import { missingAppdirLines, npmToolLine } from "#Toml";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { unitsOf } from "#Units";

type Finding = { readonly rule: string; readonly message: string; readonly line: number };
type Scope = { readonly apps: readonly string[]; readonly emails: readonly string[] };

const names = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const pinnedKey = /(?:signingkey\s*=\s*|--fingerprint["',\s=]+)["']?(?:0x)?[a-f\d]{40,64}\b/iu;
const fixture = /(?:^|\/)(?:tests|Tests)\/|\.test\.ts$|\.d\.ts$/u;

const layout = (file: string): readonly Finding[] => {
  const [root, unit = "", folder = ""] = file.split("/");
  if (root !== "apps" && root !== "packages") return [];

  if (folder.length === 0 || !names.test(unit) || (root === "apps" && !unit.includes("-")))
    return [
      { rule: "layout", message: "Use a flat, kebab-case unit with an app kind prefix", line: 1 },
    ];

  return [];
};

const selectors = (apps: readonly string[]) =>
  apps
    .filter((app) => app.startsWith("user-"))
    .flatMap((app) => {
      const owner = app.slice("user-".length);
      return [
        `github.com/${owner}/`,
        `github.com:${owner}/`,
        `github:${owner}/`,
        `cargo:${owner}/`,
        `cargo-${owner}-`,
      ];
    });

const noMatch = -1;
const findingsFor =
  (text: string) =>
  (rule: string, message: string, index: number): readonly Finding[] =>
    index < 0 || !Number.isFinite(index)
      ? []
      : [{ rule, message, line: text.slice(0, index).split("\n").length }];

const firstMatch = (text: string, candidates: readonly string[]) =>
  Math.min(
    ...candidates
      .filter(Boolean)
      .map((value) => text.indexOf(value))
      .filter((index) => index >= 0),
    Infinity,
  );

const userAppdir = (file: string, text: string): readonly Finding[] => {
  if (!file.endsWith("/mise.toml")) return [];

  return missingAppdirLines(text).map((line) => ({
    rule: "user-appdir",
    message:
      'Install GUI casks into ~/Applications with appdir = "~/Applications" (or document "# System-level:")',
    line,
  }));
};

/**
 * Check package entrypoints, cask appdir policy, ecosystem boundaries, and
 * deployment-specific fork pins.
 * @param file - Repository-relative path.
 * @param text - File contents.
 * @param hasPackageJson - Whether the unit also owns a package.json manifest.
 * @returns Ecosystem boundary diagnostics.
 */
export const npmInMise = (
  file: string,
  text: string,
  hasPackageJson: boolean,
): readonly Finding[] => {
  if (!hasPackageJson || !file.endsWith("/mise.toml")) return [];

  const line = npmToolLine(text);
  if (line === noMatch) return [];

  return [
    {
      rule: "npm-in-mise",
      message: "Declare npm packages in package.json instead of mise.toml",
      line,
    },
  ];
};

/**
 * Check package entrypoints, cask appdir policy, and deployment-specific fork pins.
 * @param file - Repository-relative path.
 * @param text - File contents or symlink target.
 * @param apps - Deployment names.
 * @returns Packaging diagnostics.
 */
export const packaging = (
  file: string,
  text: string,
  apps: readonly string[],
): readonly Finding[] => {
  const lower = text.toLowerCase();
  const finding = findingsFor(lower);
  const scripts =
    /^(?:packages|apps)\/[^/]+\/(?:scripts|tools)\//u.test(file) &&
    !file.startsWith("packages/skills/scripts/");
  const index =
    file.startsWith("packages/") && !file.endsWith(".md")
      ? firstMatch(lower, selectors(apps))
      : Infinity;
  return [
    ...finding("scripts", "Move executable logic into the package CLI", scripts ? 0 : noMatch),
    ...finding("forge", "Select personal forks in app or workspace configuration", index),
    ...userAppdir(file, text),
  ];
};

/**
 * @param file - Repository-relative path.
 * @param text - File contents or symlink target.
 * @param scope - Local identities and deployments.
 * @returns Diagnostics without matched values or source text.
 */
export const inspect = (file: string, text: string, scope: Scope): readonly Finding[] => {
  const lower = text.toLowerCase();
  const finding = findingsFor(lower);
  const common = [
    ...layout(file),
    ...finding(
      "private-email",
      "Keep private addresses in local Git profiles",
      firstMatch(
        lower,
        scope.emails.map((email) => email.toLowerCase()),
      ),
    ),
  ];
  if (!file.startsWith("packages/") || file.endsWith(".md")) return common;

  const appPath = new RegExp(
    String.raw`(?<![\w.-])apps/(?:${scope.apps.map((app) => RegExp.escape(app)).join("|")})(?![\w-])`,
    "u",
  );
  const home = fixture.test(file)
    ? noMatch
    : lower.search(
        /^(?!\s*\/\/).*?(?<!\w)(?:\/users|\/home)\/(?!linuxbrew\/|example\/|sample\/)[\w.-]+\//mu,
      );
  return [
    ...common,
    ...finding(
      "identity",
      "Select signing keys in the user app",
      fixture.test(file) ? noMatch : lower.search(pinnedKey),
    ),
    ...finding("home", "Resolve paths from the environment", home),
    ...finding(
      "composition",
      "Pass settings from the app into the package",
      scope.apps.length === 0 ? noMatch : lower.search(appPath),
    ),
  ];
};

class PolicyFailure extends Data.TaggedError("PolicyFailure")<{ readonly message: string }> {}

const profiles = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* Config.String("HOME");
  const config = yield* Config.String("XDG_CONFIG_HOME").pipe(Config.withDefault(""));
  const dir = path.join(config || path.join(home, ".config"), "git", "profiles");
  const entries = yield* fs
    .readDirectory(dir)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed([])));
  const files = entries.filter((name) => name.endsWith(".local"));
  if (files.length === 0)
    yield* Console.warn("No local Git profiles. Private email matching is unavailable.");

  return yield* Effect.forEach(files, (name) =>
    Run.text(
      ChildProcess.make(
        "git",
        ["config", "--no-includes", "--file", path.join(dir, name), "--get-all", "user.email"],
        { extendEnv: true, stdin: "ignore" },
      ),
      { trim: false },
    ).pipe(
      Effect.map((out) => out.trim().split("\n")),
      Effect.mapError(() => new PolicyFailure({ message: "Cannot read profile email settings" })),
    ),
  ).pipe(Effect.map(Array.flatten));
});

const requiredFiles = Effect.fn("policy.requiredFiles")(function* (files: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const required = unitsOf(files).map((unit) => `${unit}/README.md`);
  const missing = yield* Effect.filter(required, (file) =>
    fs.lstat(file).pipe(
      Effect.map((info) => info.type !== "File"),
      Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(true)),
    ),
  );
  return missing.map((file) => `${file}:1:1: error: [layout] Missing required file`);
});

export const check = Effect.fn("policy.check")(function* (
  files: readonly string[],
  mode: "check" | "packaging" | "diagnose",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const apps = (yield* fs.readDirectory("apps")).filter((name) => /^(?:user|device)-/u.test(name));
  const scope = { apps, emails: mode === "check" ? yield* profiles : [] };
  const relative = Array.dedupe(
    files.map((file) => path.relative(path.resolve("."), path.resolve(file))),
  );
  const messages = yield* Effect.forEach(
    relative,
    (file) =>
      Effect.gen(function* () {
        if (file.startsWith("../") || file === "..")
          return yield* new PolicyFailure({ message: "Expected a repository path" });

        const info = yield* fs.lstat(file);
        const text =
          info.type === "SymbolicLink" ? yield* fs.readLink(file) : yield* fs.readFileString(file);
        const hasPackageJson = file.endsWith("/mise.toml")
          ? yield* fs.exists(path.join(path.dirname(file), "package.json"))
          : false;
        const findings = [
          ...(mode === "packaging" ? [] : inspect(file, text, scope)),
          ...packaging(file, text, apps),
          ...npmInMise(file, text, hasPackageJson),
        ];
        return findings.map(
          ({ rule, line, message }) => `${file}:${line}:1: error: [${rule}] ${message}`,
        );
      }),
    { concurrency: 8 },
  );
  const errors = [...(yield* requiredFiles(relative)), ...messages.flat()];
  if (errors.length > 0) {
    yield* Console.error(errors.join("\n"));
    yield* new PolicyFailure({ message: "Repository policy failed" });
  }
});
