/**
 * Compose the real device apps read-only, reverse discovery, materialize a
 * plan in disposable roots, repeat with zero mutations, and reject drift.
 */
// oxlint-disable eslint/max-statements, eslint/max-lines-per-function -- Integration scenarios keep setup and assertions together.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, PathFilter } from "effect";
import { composeDevice, materializeDevicePlan } from "@universe/isomer/Composition";
import type { DevicePlan } from "@universe/isomer/Composition";
import { expect } from "bun:test";

const checkoutRoot = Effect.gen(function* () {
  return (yield* Path.Path).resolve(import.meta.dir, "../../..");
});
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
});
const otherExecute = 0o001;
const groupExecute = 0o010;
const ownerExecute = 0o100;
const binaryBase = 2;
const isExecutable = (mode: number): boolean =>
  [otherExecute, groupExecute, ownerExecute].some(
    (bit) => Math.floor(mode / bit) % binaryBase === 1,
  );
const fileContents = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs.glob(PathFilter.select("**/*", { dot: true }), { root });
    return yield* Effect.forEach(entries, (relative) => {
      const file = path.join(root, relative);
      return fs
        .stat(file)
        .pipe(
          Effect.flatMap((info) =>
            info.type === "Directory" ? Effect.succeed("") : fs.readFileString(file),
          ),
        );
    });
  });

const packageNames = (root: string, app: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const conf = path.join(root, "apps", app, "mise-config", "conf.d");
    const names = (yield* fs.readDirectory(conf)).toSorted();
    const directories = yield* Effect.forEach(names, (name) =>
      fs.readLink(path.join(conf, name)).pipe(Effect.map((target) => path.resolve(conf, target))),
    );
    return { names, directories };
  });

const checkDevice = Effect.fn("IsomerCompositionTest.checkDevice")(function* (
  root: string,
  app: string,
) {
  const path = yield* Path.Path;
  const appRoot = path.join(root, "apps", app);
  const plan = yield* composeDevice(appRoot);
  const reversed = yield* composeDevice(appRoot, { discoveryOrder: "descending" });
  expect(reversed).toEqual(plan);
  const expected = yield* packageNames(root, app);
  expect(plan.packages.map((item) => item.name)).toEqual(expected.names);
  expect(plan.packages.map((item) => item.directory)).toEqual(expected.directories);
  expect(plan.digest).toMatch(/^[a-f0-9]{64}$/u);
  return plan;
});

const ownersOf = (plan: DevicePlan) =>
  new Set(["device", ...plan.packages.map((item) => item.name)]);

const checkInventory = (plan: DevicePlan, appRoot: string) => {
  const owners = ownersOf(plan);
  for (const dotfile of plan.dotfiles) {
    expect(owners.has(dotfile.owner)).toBeTrue();
  }
  for (const tool of plan.tools) {
    expect(tool.owners.every((owner) => owners.has(owner))).toBeTrue();
  }
  for (const variable of plan.vars) {
    expect(variable.owners.every((owner) => owners.has(owner))).toBeTrue();
  }
  for (const pkg of plan.packages) {
    const expectedTargets = plan.dotfiles
      .filter((item) => item.owner === pkg.name)
      .map((item) => item.target)
      .toSorted();
    expect(pkg.dotfiles.toSorted()).toEqual(expectedTargets);
    expect(pkg.manifest.startsWith(appRoot) || pkg.directory.length > 0).toBeTrue();
  }
};

Testing.effect("composes device-macos deterministically and matches its conf.d links", () =>
  Effect.gen(function* () {
    const root = yield* checkoutRoot;
    const plan = yield* checkDevice(root, "device-macos");
    checkInventory(plan, `${root}/apps/device-macos`);
    expect(plan.packages.length).toBeGreaterThan(0);
    expect(plan.dotfiles.find((item) => item.target === "~/.zshenv")).toMatchObject({
      owner: "xdg",
      source: "files/zshenv",
    });
    expect(
      plan.dotfiles.find((item) => item.target === "~/.config/catppuccin/latte/bat.conf"),
    ).toMatchObject({
      owner: "cli-tools",
      content: '--theme="Catppuccin Latte"',
    });
    expect(plan.tools.find((item) => item.name === "jq")).toMatchObject({ owners: ["cli-tools"] });
  }),
);

Testing.effect("composes device-zeus with user-gkze and reverses discovery identically", () =>
  Effect.gen(function* () {
    const root = yield* checkoutRoot;
    const path = yield* Path.Path;
    const plan = yield* checkDevice(root, "device-zeus");
    checkInventory(plan, path.join(root, "apps/device-zeus"));
    const user = plan.packages.find((item) => item.name === "user");
    expect(user).toMatchObject({
      kind: "user",
      manifest: path.join(root, "apps/user-gkze/mise.toml"),
    });
    expect(plan.dotfiles.find((item) => item.target === "~/.config/git/user")).toMatchObject({
      owner: "user",
      source: "files/git/user",
    });
    expect(plan.vars.find((item) => item.name === "hostname")).toMatchObject({
      owners: ["device"],
      value: "{{ exec(command='/usr/sbin/scutil --get LocalHostName') }}",
    });
  }),
);

Testing.effect(
  "materialization skips unsupported entries, stays idempotent and refuses user drift",
  () =>
    Effect.gen(function* () {
      const root = yield* checkoutRoot;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const plan = yield* composeDevice(path.join(root, "apps/device-zeus"));
      const target = yield* freshRoot;
      const refusedDefault = yield* Effect.flip(materializeDevicePlan(plan, target));
      expect(refusedDefault).toMatchObject({
        _tag: "CompositionError",
        reason: "UnsupportedDotfile",
      });
      expect(yield* fs.readDirectory(target)).toEqual([]);
      const first = yield* materializeDevicePlan(plan, target, { skipUnsupported: true });
      expect(first.mutatedCount).toBeGreaterThan(0);
      expect(first.unsupported.length).toBeGreaterThan(0);
      const reasons = new Set(first.unsupported.map((item) => item.reason));
      expect(reasons).toContain("external-source");
      expect(reasons).toContain("unsupported-mode");
      expect(reasons).toContain("unsupported-merge");
      expect(first.unsupported).toContainEqual({
        target: "~/.config/catppuccin/latte/atuin/config.toml",
        reason: "unsupported-mode",
      });
      expect(first.unsupported).toContainEqual({
        target: "~/.config/pi/agent/settings.json/theme",
        reason: "unsupported-merge",
      });
      expect(first.unsupported).toContainEqual({
        target: "~/.config/catppuccin/latte/fzfrc",
        reason: "external-source",
      });
      const skipped = new Set(first.unsupported.map((item) => item.target));
      for (const dotfile of plan.dotfiles) {
        const destination = path.join(target, ...dotfile.path.split("/"));
        if (skipped.has(dotfile.target)) {
          expect(yield* fs.exists(destination)).toBe(false);
        } else {
          const info = yield* fs.lstat(destination);
          expect(["SymbolicLink", "Directory"]).toContain(info.type);
        }
      }
      expect(yield* fs.readFileString(path.join(target, ".zshenv"))).toBe(
        yield* fs.readFileString(path.join(root, "packages/xdg/files/zshenv")),
      );
      const orgDir = path.join(target, ".local/bin/org-dir");
      const orgDirInfo = yield* fs.stat(orgDir);
      expect(isExecutable(orgDirInfo.mode)).toBeTrue();
      for (const text of yield* fileContents(target)) {
        expect(text.includes("Isomer placeholder")).toBe(false);
      }
      yield* fs.writeFileString(path.join(target, ".user-note"), "keep\n");
      const again = yield* materializeDevicePlan(
        yield* composeDevice(path.join(root, "apps/device-zeus")),
        target,
        { skipUnsupported: true },
      );
      expect(again.generationId).toBe(first.generationId);
      expect(again.mutatedCount).toBe(0);
      expect(yield* fs.readFileString(path.join(target, ".user-note"))).toBe("keep\n");
      yield* fs.remove(path.join(target, ".zshenv"));
      yield* fs.writeFileString(path.join(target, ".zshenv"), "user-owned\n");
      const refused = yield* Effect.flip(
        materializeDevicePlan(plan, target, { skipUnsupported: true }),
      );
      expect(refused).toMatchObject({ _tag: "ActivationError", reason: "DriftRefused" });
      expect(yield* fs.readFileString(path.join(target, ".zshenv"))).toBe("user-owned\n");
    }),
);
