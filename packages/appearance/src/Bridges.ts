/**
 * Link standard XDG config paths (`~/.config/starship.toml`, etc.) through
 * `<appearanceDir>/current/...` for every tool present on the current device.
 */
import { Console, Effect, FileSystem, Option, Path } from "effect";
import { StagedFile } from "effected/files/StagedFile";

const xdgBridges: readonly { readonly relativeTarget: string; readonly configPath: string }[] = [
  { relativeTarget: "starship.toml", configPath: "starship.toml" },
  { relativeTarget: "bat.conf", configPath: "bat/config" },
  { relativeTarget: "eza/theme.yml", configPath: "eza/theme.yml" },
  { relativeTarget: "atuin/config.toml", configPath: "atuin/config.toml" },
  { relativeTarget: "fzfrc", configPath: "fzf/fzfrc" },
  { relativeTarget: "pgclirc", configPath: "pgcli/config" },
];

type Bridge = (typeof xdgBridges)[number];

type SyncContext = {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly dir: string;
  readonly configHome: string;
};

// Whether the symlink at `link` names a path inside `dir`.
const pointsInside = (
  path: Path.Path,
  { dir, link, target }: { readonly dir: string; readonly link: string; readonly target: string },
): boolean => {
  const base = path.resolve(dir);
  const resolved = path.resolve(path.dirname(link), target);
  return resolved === base || resolved.startsWith(`${base}${path.sep}`);
};

const lstatOptional = Effect.fn("lstatOptional")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(file).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(Option.none<FileSystem.File.Info>()),
    ),
  );
});

const refreshExisting = Effect.fn("refreshExisting")(function* (
  context: SyncContext,
  existing: {
    readonly link: string;
    readonly target: string;
    readonly entry: FileSystem.File.Info;
  },
) {
  if (existing.entry.type !== "SymbolicLink") {
    yield* Console.error(
      `appearance: skipping ${existing.link}: existing ${existing.entry.type} is not managed by appearance`,
    );
    return;
  }

  const raw = yield* context.fs.readLink(existing.link);
  if (!pointsInside(context.path, { dir: context.dir, link: existing.link, target: raw })) {
    yield* Console.error(
      `appearance: skipping ${existing.link}: symlink to ${raw} is outside ${context.dir}`,
    );
    return;
  }

  const targetExists = yield* context.fs.exists(existing.target);
  yield* targetExists
    ? StagedFile.symlink(existing.link, existing.target)
    : context.fs.remove(existing.link, { force: true });
});

const syncBridge = Effect.fn("syncBridge")(function* (context: SyncContext, bridge: Bridge) {
  const { fs, path, dir, configHome } = context;
  const target = path.join(dir, "current", bridge.relativeTarget);
  const link = path.join(configHome, bridge.configPath);
  const entry = yield* lstatOptional(link);
  if (Option.isSome(entry)) {
    yield* refreshExisting(context, { link, target, entry: entry.value });
    return;
  }

  if (!(yield* fs.exists(target))) return;
  yield* fs.makeDirectory(path.dirname(link), { recursive: true });
  yield* StagedFile.symlink(link, target);
});

/**
 * Create or refresh standard XDG bridge symlinks for every appearance-managed
 * tool present in `<dir>/current`, pruning managed links whose target is gone.
 * Existing regular files, directories, and foreign symlinks are left untouched.
 */
export const syncXDGBridges = Effect.fn("syncXDGBridges")(function* (
  dir: string,
  configHome: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const context: SyncContext = { fs, path, dir, configHome };
  yield* Effect.forEach(
    xdgBridges,
    Effect.fnUntraced(function* (bridge) {
      yield* syncBridge(context, bridge);
    }),
    { discard: true },
  );
});
