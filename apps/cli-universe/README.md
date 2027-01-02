# Universe CLI

Top-level [Effect](https://effect.website) CLI compositor that mounts each
workspace package's exported `./Cli` command as a subcommand under `universe`.

## What it provides

- **Composable root command** ([`src/index.ts`](src/index.ts)): mounts
  `@universe/build-volume/Cli` (`universe build-volume status|ensure`),
  [Appearance](../../packages/appearance) (`universe appearance flavor|editor-theme`),
  [macOS desktop](../../packages/macos-desktop) (`universe macos-desktop hostname <name>` and
  `universe macos-desktop power`),
  [Shell](../../packages/shell) (`universe shell zsh-completions|man-pages`),
  `sync-bins` ([`src/WorkspaceBins.ts`](src/WorkspaceBins.ts)), and
  serves as the single entrypoint as existing packages migrate from `scripts/`
  to library + `./Cli` + `bin` exports.
- **Workspace bin sync** ([`src/WorkspaceBins.ts`](src/WorkspaceBins.ts)):
  reconciles every workspace package's `package.json` `"bin"` entries into
  `.mise/bin/<workspace-dir>/` (triggered automatically by
  [`mise.toml`](../../mise.toml)'s `[deps.workspace-bins]`), so
  [mise](https://mise.jdx.dev) exposes `universe` on `$PATH` throughout the
  repository and each package's own exported executables on `$PATH` when `cwd`
  is inside that package.
- **Executable** ([`src/Bin.ts`](src/Bin.ts)): exposed via
  [`package.json`](package.json)'s `"bin": { "universe": "./src/Bin.ts" }`.

## How it fits in

Packages own their library API (`src/index.ts`), their composable `effect/cli`
command (`src/Cli.ts` exported at `./Cli`), and a standalone `bin`. This app
composes them into one discoverable `universe` CLI.
