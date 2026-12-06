/**
 * Root Tangram aggregator for `universe`.
 *
 * Composes every `packages/*` and `apps/*` boundary unit's `tangram.ts` so
 * both `tg build --no-lock ./packages/<pkg>#check` and `tg build --no-lock .#check`
 * (and `.#test`) execute natively with per-unit and per-file memoization.
 */
import * as cliUniverse from "./apps/cli-universe/tangram.ts";
import * as deviceZeus from "./apps/device-zeus/tangram.ts";
import * as userGkze from "./apps/user-gkze/tangram.ts";
import * as buildVolume from "./packages/build-volume/tangram.ts";
import * as catppuccin from "./packages/catppuccin/tangram.ts";
import * as cliTools from "./packages/cli-tools/tangram.ts";
import * as codingAgents from "./packages/coding-agents/tangram.ts";
import * as effectBun from "./packages/effect-bun/tangram.ts";
import * as git from "./packages/git/tangram.ts";
import * as gnuUserland from "./packages/gnu-userland/tangram.ts";
import * as macosDesktop from "./packages/macos-desktop/tangram.ts";
import * as macosTcc from "./packages/macos-tcc/tangram.ts";
import * as meerkat from "./packages/meerkat/tangram.ts";
import * as miseAppleSdk from "./packages/mise-apple-sdk/tangram.ts";
import * as miseSparkle from "./packages/mise-sparkle/tangram.ts";
import * as miseZed from "./packages/mise-zed/tangram.ts";
import * as miseZoom from "./packages/mise-zoom/tangram.ts";
import * as neovim from "./packages/neovim/tangram.ts";
import * as openpgpCard from "./packages/openpgp-card/tangram.ts";
import * as oxlintEffect from "./packages/oxlint-effect/tangram.ts";
import * as oxlintPluginUniverse from "./packages/oxlint-plugin-universe/tangram.ts";
import * as rex from "./packages/rex/tangram.ts";
import * as runtimes from "./packages/runtimes/tangram.ts";
import * as secrets from "./packages/secrets/tangram.ts";
import * as sequoiaKeystore from "./packages/sequoia-keystore/tangram.ts";
import * as sequoiaSecureEnclave from "./packages/sequoia-secure-enclave/tangram.ts";
import * as shell from "./packages/shell/tangram.ts";
import * as skills from "./packages/skills/tangram.ts";
import * as ssh from "./packages/ssh/tangram.ts";
import * as starship from "./packages/starship/tangram.ts";
import * as tangramPkg from "./packages/tangram/tangram.ts";
import { Effect } from "./packages/tangram/src/generated/effect.tg.ts";
import * as Tg from "./packages/tangram/src/tg.tg.ts";
import * as unixUserland from "./packages/unix-userland/tangram.ts";
import * as xcode from "./packages/xcode/tangram.ts";
import * as xdg from "./packages/xdg/tangram.ts";
import * as zed from "./packages/zed/tangram.ts";
import * as zedEfm from "./packages/zed-efm/tangram.ts";
import * as zedTangram from "./packages/zed-tangram/tangram.ts";

export const metadata: tangramPkg.PackageMetadata = {
  name: "universe",
  version: "0.1.0",
};

type CheckableUnit = {
  readonly metadata: tangramPkg.PackageMetadata;
  readonly check: (tools?: tangramPkg.CheckTools) => Promise<tg.Directory>;
};

const units: ReadonlyArray<CheckableUnit> = [
  cliUniverse,
  deviceZeus,
  userGkze,
  buildVolume,
  catppuccin,
  cliTools,
  codingAgents,
  effectBun,
  git,
  gnuUserland,
  macosDesktop,
  macosTcc,
  meerkat,
  miseAppleSdk,
  miseSparkle,
  miseZed,
  miseZoom,
  neovim,
  openpgpCard,
  oxlintEffect,
  oxlintPluginUniverse,
  rex,
  runtimes,
  secrets,
  sequoiaKeystore,
  sequoiaSecureEnclave,
  shell,
  skills,
  ssh,
  starship,
  tangramPkg,
  unixUserland,
  xcode,
  xdg,
  zed,
  zedEfm,
  zedTangram,
];

const luaTestUnits = [miseAppleSdk, miseSparkle, miseZed, miseZoom] as const;

/** Run every boundary unit's `check` target concurrently with per-file memoization. */
export const check = (tools: tangramPkg.CheckTools = {}): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      const results = yield* Effect.forEach(
        units,
        (unit) =>
          Tg.buildTarget(unit.check, tools).pipe(
            Effect.map((dir) => [unit.metadata.name, dir] as const),
          ),
        { concurrency: "unbounded" },
      );
      return yield* Tg.directory(Object.fromEntries(results));
    }),
  );

/** Default Tangram target (`tg build --no-lock .`): checks all boundary units using local mise-pinned tools. */
export default (): Promise<tg.Directory> => check(tangramPkg.defaultCheckTools);

/** Run every LuaUnit package's `test` target concurrently inside Tangram's sandbox. */
export const test = (
  runtime: tangramPkg.LuaUnitTools | undefined = tangramPkg.defaultLuaUnitTools,
): Promise<tg.Directory> =>
  Tg.runTarget(
    Effect.gen(function* () {
      if (runtime === undefined) {
        return yield* new Tg.TangramError({
          operation: "root.test",
          cause: "missing LuaUnitTools; run `mise run tangram:tools` first or pass -A",
        });
      }
      const results = yield* Effect.forEach(
        luaTestUnits,
        (unit) =>
          Tg.buildTarget(unit.test, runtime).pipe(
            Effect.map((dir) => [unit.metadata.name, dir] as const),
          ),
        { concurrency: "unbounded" },
      );
      return yield* Tg.directory(Object.fromEntries(results));
    }),
  );
