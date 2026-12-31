/**
 * Verify person-neutral device and user composition in disposable roots:
 * deterministic discovery order, idempotent materialization, drift refusal
 * and dotfile collision rejection.
 */
// oxlint-disable eslint/max-statements, eslint/max-lines-per-function -- Integration scenarios keep fixture setup and assertions together.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { composeDevice, materializeDevicePlan } from "#Composition";
import { expect } from "bun:test";

const executableMode = 0o755;
const otherExecute = 0o001;
const groupExecute = 0o010;
const ownerExecute = 0o100;
const binaryBase = 2;
const isExecutable = (mode: number): boolean =>
  [otherExecute, groupExecute, ownerExecute].some(
    (bit) => Math.floor(mode / bit) % binaryBase === 1,
  );

const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
});

const seedDevice = Effect.fn("CompositionTest.seedDevice")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const device = path.join(root, "device-sample");
  const conf = path.join(device, "mise-config", "conf.d");
  yield* fs.makeDirectory(conf, { recursive: true });
  yield* fs.writeFileString(
    path.join(device, "mise-config", "config.toml"),
    '[vars]\nhostname = "sample"\n[tools]\ntool-dev = "1.0.0"\n',
  );
  const pkg = path.join(root, "packages", "shell");
  yield* fs.makeDirectory(path.join(pkg, "files"), { recursive: true });
  yield* fs.writeFileString(path.join(pkg, "files", "env"), "export SAMPLE=1\n");
  yield* fs.writeFileString(path.join(pkg, "files", "tool"), "#!/bin/sh\necho ok\n");
  yield* fs.chmod(path.join(pkg, "files", "tool"), executableMode);
  yield* fs.writeFileString(
    path.join(pkg, "mise.toml"),
    '[tools]\ntool-pkg = "2.0.0"\n[dotfiles]\n"~/.sample-env" = { source = "files/env" }\n"~/.local/bin/tool" = { source = "files/tool" }\n"~/.config/sample/theme" = { content = "latte" }\n',
  );
  const user = path.join(root, "users", "person");
  yield* fs.makeDirectory(path.join(user, "files"), { recursive: true });
  yield* fs.writeFileString(path.join(user, "files", "profile"), "name = person\n");
  yield* fs.writeFileString(
    path.join(user, "mise.toml"),
    '[tools]\ntool-user = "3.0.0"\n[dotfiles]\n"~/.config/sample/user" = { source = "files/profile" }\n',
  );
  yield* fs.symlink(pkg, path.join(conf, "shell"));
  yield* fs.symlink(user, path.join(conf, "user"));
  return device;
});

Testing.effect("composes packages and user deterministically regardless of discovery order", () =>
  Effect.gen(function* () {
    const root = yield* freshRoot;
    const device = yield* seedDevice(root);
    const asc = yield* composeDevice(device, { discoveryOrder: "ascending" });
    const desc = yield* composeDevice(device, { discoveryOrder: "descending" });
    const otherRoot = yield* freshRoot;
    const otherPlan = yield* composeDevice(yield* seedDevice(otherRoot));
    expect(desc).toEqual(asc);
    expect(otherPlan.digest).toBe(asc.digest);
    expect(asc.packages.map((item) => item.name)).toEqual(["shell", "user"]);
    expect(asc.packages.find((item) => item.name === "user")?.kind).toBe("user");
    expect(asc.vars.find((item) => item.name === "hostname")?.value).toBe("sample");
  }),
);

Testing.effect("materialization is idempotent on repeat and refuses user drift", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* freshRoot;
    const device = yield* seedDevice(root);
    const target = yield* freshRoot;
    const plan = yield* composeDevice(device);
    const first = yield* materializeDevicePlan(plan, target);
    expect(first.mutatedCount).toBeGreaterThan(0);
    expect(yield* fs.readFileString(path.join(target, ".sample-env"))).toBe("export SAMPLE=1\n");
    const tool = path.join(target, ".local/bin/tool");
    const toolInfo = yield* fs.stat(tool);
    expect(isExecutable(toolInfo.mode)).toBeTrue();
    expect(yield* fs.readFileString(path.join(target, ".config/sample/user"))).toBe(
      "name = person\n",
    );
    yield* fs.writeFileString(path.join(target, ".user-note"), "keep\n");
    const second = yield* materializeDevicePlan(yield* composeDevice(device), target);
    expect(second.generationId).toBe(first.generationId);
    expect(second.mutatedCount).toBe(0);
    expect(yield* fs.readFileString(path.join(target, ".user-note"))).toBe("keep\n");
    yield* fs.remove(path.join(target, ".sample-env"));
    yield* fs.writeFileString(path.join(target, ".sample-env"), "edited\n");
    const refused = yield* Effect.flip(materializeDevicePlan(plan, target));
    expect(refused).toMatchObject({ _tag: "ActivationError", reason: "DriftRefused" });
    expect(yield* fs.readFileString(path.join(target, ".sample-env"))).toBe("edited\n");
  }),
);

Testing.effect("composition rejects colliding dotfile targets", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* freshRoot;
    const device = path.join(root, "device-test");
    const conf = path.join(device, "mise-config", "conf.d");
    yield* fs.makeDirectory(conf, { recursive: true });
    yield* fs.writeFileString(path.join(device, "mise-config", "config.toml"), "");
    for (const name of ["first", "second"]) {
      const directory = path.join(root, "packages", name);
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* fs.writeFileString(
        path.join(directory, "mise.toml"),
        '[dotfiles]\n"~/.collide" = { content = "one" }\n',
      );
      yield* fs.symlink(directory, path.join(conf, name));
    }
    const refused = yield* Effect.flip(composeDevice(device));
    expect(refused).toMatchObject({ _tag: "CompositionError", reason: "DotfileCollision" });
    expect(refused.sources).toEqual(["first", "second"]);
  }),
);

Testing.effect("fails closed on unsupported dotfiles and reports every skipped entry", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* freshRoot;
    const device = path.join(root, "device-unsupported");
    const conf = path.join(device, "mise-config", "conf.d");
    yield* fs.makeDirectory(conf, { recursive: true });
    yield* fs.writeFileString(path.join(device, "mise-config", "config.toml"), "");
    const pkg = path.join(root, "packages", "sample");
    yield* fs.makeDirectory(path.join(pkg, "files"), { recursive: true });
    yield* fs.writeFileString(path.join(pkg, "files", "theme.tera"), "theme = {{ vars.theme }}\n");
    yield* fs.writeFileString(path.join(pkg, "files", "settings.json"), '{"ui": true}');
    yield* fs.writeFileString(
      path.join(pkg, "mise.toml"),
      [
        "[dotfiles]",
        '"~/.local/share/external" = { source = "~/.local/share/source" }',
        '"~/.config/sample/theme" = { source = "files/theme.tera", mode = "template" }',
        '"~/.config/sample/settings.json/ui" = { source = "files/settings.json", merge = true }',
        '"~/.config/sample/ok" = { content = "ok" }',
        "",
      ].join("\n"),
    );
    yield* fs.symlink(pkg, path.join(conf, "sample"));
    const plan = yield* composeDevice(device);
    const target = yield* freshRoot;
    const refused = yield* Effect.flip(materializeDevicePlan(plan, target));
    expect(refused._tag).toBe("CompositionError");
    if (refused._tag === "CompositionError") {
      expect(refused.reason).toBe("UnsupportedDotfile");
      expect(refused.detail).toContain("~/.local/share/external");
      expect(refused.details).toEqual([
        "~/.config/sample/settings.json/ui: unsupported-merge",
        "~/.config/sample/theme: unsupported-mode",
        "~/.local/share/external: external-source",
      ]);
    }
    expect(yield* fs.readDirectory(target)).toEqual([]);
    const skipped = yield* materializeDevicePlan(plan, target, { skipUnsupported: true });
    expect(skipped.unsupported).toEqual([
      { target: "~/.config/sample/settings.json/ui", reason: "unsupported-merge" },
      { target: "~/.config/sample/theme", reason: "unsupported-mode" },
      { target: "~/.local/share/external", reason: "external-source" },
    ]);
    expect(yield* fs.readFileString(path.join(target, ".config/sample/ok"))).toBe("ok");
    for (const item of skipped.unsupported) {
      const omitted = path.join(target, ...item.target.replace(/^~\//u, "").split("/"));
      expect(yield* fs.exists(omitted)).toBe(false);
    }
  }),
);

Testing.effect("refuses package-relative sources that escape the package", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* freshRoot;
    const device = path.join(root, "device-unsafe");
    const conf = path.join(device, "mise-config", "conf.d");
    yield* fs.makeDirectory(conf, { recursive: true });
    yield* fs.writeFileString(path.join(device, "mise-config", "config.toml"), "");
    const pkg = path.join(root, "packages", "unsafe");
    yield* fs.makeDirectory(path.join(pkg, "files"), { recursive: true });
    const secret = path.join(root, "secret");
    yield* fs.writeFileString(secret, "secret\n");
    yield* fs.symlink(secret, path.join(pkg, "files", "escape"));
    yield* fs.writeFileString(
      path.join(pkg, "mise.toml"),
      '[dotfiles]\n"~/.config/unsafe/link" = { source = "files/escape" }\n',
    );
    yield* fs.symlink(pkg, path.join(conf, "unsafe"));
    const target = yield* freshRoot;
    const symlinkPlan = yield* composeDevice(device);
    const symlinkRefused = yield* Effect.flip(materializeDevicePlan(symlinkPlan, target));
    expect(symlinkRefused).toMatchObject({ _tag: "CompositionError", reason: "UnsafeSource" });
    expect(yield* fs.readDirectory(target)).toEqual([]);
    yield* fs.writeFileString(
      path.join(pkg, "mise.toml"),
      '[dotfiles]\n"~/.config/unsafe/traversal" = { source = "../secret" }\n',
    );
    const traversalPlan = yield* composeDevice(device);
    const traversalRefused = yield* Effect.flip(materializeDevicePlan(traversalPlan, target));
    expect(traversalRefused).toMatchObject({ _tag: "CompositionError", reason: "UnsafeSource" });
    expect(yield* fs.readDirectory(target)).toEqual([]);
  }),
);
