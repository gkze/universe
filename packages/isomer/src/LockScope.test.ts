/**
 * Verify Isomer.lock scope classification for workspace roots, members,
 * excluded directories, standalone repositories, nested lock conflicts and
 * symlinked targets.
 */
// oxlint-disable eslint/max-lines -- Workspace scope fixtures and resolution scenarios stay together in one suite.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path } from "effect";
import { describe, expect, test } from "bun:test";
import { matchesScopePattern, resolveLockScope } from "#LockScope";

const workspaceConfig = {
  rootDir: "/unused",
  members: ["packages/*", "apps/cli-universe"],
  exclude: ["apps/device-*", "apps/user-*"],
};

describe("workspace lock scope", () => {
  test("matches members by glob, literal prefix and exclusion patterns", () => {
    expect(matchesScopePattern("packages/isomer", "packages/*")).toBe(true);
    expect(matchesScopePattern("packages/isomer/src", "packages/*")).toBe(true);
    expect(matchesScopePattern("packages", "packages/*")).toBe(false);
    expect(matchesScopePattern("apps/cli-universe", "apps/cli-universe")).toBe(true);
    expect(matchesScopePattern("apps/cli-universe/src", "apps/cli-universe")).toBe(true);
    expect(matchesScopePattern("apps/device-demo", "apps/device-*")).toBe(true);
    expect(matchesScopePattern("apps/device-demo", "apps/cli-universe")).toBe(false);
    expect(matchesScopePattern("packages/isomer", "**")).toBe(true);
  });

  Testing.effect("classifies the workspace root as a workspace scope even with its own lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      yield* fs.writeFileString(path.join(root, "Isomer.lock"), "{}\n");
      const scope = yield* resolveLockScope(root, { ...workspaceConfig, rootDir: root });
      expect(scope).toEqual({
        kind: "workspace",
        targetDir: root,
        lockPath: path.join(root, "Isomer.lock"),
        workspaceRoot: root,
      });
    }),
  );

  Testing.effect("binds workspace members to the root lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const member = path.join(root, "packages", "isomer");
      const cli = path.join(root, "apps", "cli-universe");
      yield* fs.makeDirectory(member, { recursive: true });
      yield* fs.makeDirectory(path.join(cli, "src"), { recursive: true });
      const config = { ...workspaceConfig, rootDir: root };
      const memberScope = yield* resolveLockScope(member, config);
      expect(memberScope).toEqual({
        kind: "workspace",
        targetDir: member,
        lockPath: path.join(root, "Isomer.lock"),
        workspaceRoot: root,
      });
      const nestedTarget = yield* resolveLockScope(path.join(cli, "src"), config);
      expect(nestedTarget.kind).toBe("workspace");
      expect(nestedTarget.lockPath).toBe(path.join(root, "Isomer.lock"));
    }),
  );

  Testing.effect("fails closed on ancestor member locks for nested subdirectories", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const member = path.join(root, "packages", "a");
      const nestedLock = path.join(member, "Isomer.lock");
      const deep = path.join(member, "src", "deep");
      yield* fs.makeDirectory(deep, { recursive: true });
      yield* fs.writeFileString(nestedLock, "{}\n");
      const config = { ...workspaceConfig, rootDir: root };
      const conflict = yield* Effect.flip(resolveLockScope(deep, config));
      expect(conflict._tag).toBe("NestedLockConflict");
      expect(conflict).toMatchObject({
        reason: "NestedLockConflict",
        targetDir: deep,
        nestedLock,
        workspaceRoot: root,
        lockPath: path.join(root, "Isomer.lock"),
      });
    }),
  );

  Testing.effect("fails closed on nested locks inside workspace members and allows override", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const member = path.join(root, "packages", "isomer");
      const nestedLock = path.join(member, "Isomer.lock");
      yield* fs.makeDirectory(member, { recursive: true });
      yield* fs.writeFileString(nestedLock, "{}\n");
      const config = { ...workspaceConfig, rootDir: root };
      const conflict = yield* Effect.flip(resolveLockScope(member, config));
      expect(conflict._tag).toBe("NestedLockConflict");
      expect(conflict).toMatchObject({
        reason: "NestedLockConflict",
        targetDir: member,
        nestedLock,
        workspaceRoot: root,
        lockPath: path.join(root, "Isomer.lock"),
      });

      const override = path.join(root, "custom-isomer.lock");
      const resolvedOverride = yield* resolveLockScope(member, config, { lockOverride: override });
      expect(resolvedOverride).toEqual({
        kind: "override",
        targetDir: member,
        lockPath: override,
      });
    }),
  );

  Testing.effect("canonicalizes symlinked targets and workspace roots", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const member = path.join(root, "packages", "isomer");
      const outside = yield* Testing.temporaryDirectory;
      const linkMember = path.join(root, "link-member");
      const linkOutside = path.join(root, "link-outside");
      const linkRoot = path.join(root, "link-root");
      yield* fs.makeDirectory(member, { recursive: true });
      yield* fs.symlink(member, linkMember);
      yield* fs.symlink(outside, linkOutside);
      yield* fs.symlink(root, linkRoot);

      const config = { ...workspaceConfig, rootDir: linkRoot };
      const memberScope = yield* resolveLockScope(linkMember, config);
      expect(memberScope).toEqual({
        kind: "workspace",
        targetDir: member,
        lockPath: path.join(root, "Isomer.lock"),
        workspaceRoot: root,
      });

      const outsideScope = yield* resolveLockScope(linkOutside, config);
      expect(outsideScope).toEqual({
        kind: "standalone",
        targetDir: outside,
        lockPath: path.join(outside, "Isomer.lock"),
      });
    }),
  );

  Testing.effect("binds excluded directories and outside repos locally", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const device = path.join(root, "apps", "device-demo");
      const deviceConfig = path.join(device, "mise-config");
      const outside = yield* Testing.temporaryDirectory;
      yield* fs.makeDirectory(deviceConfig, { recursive: true });
      yield* fs.writeFileString(path.join(device, "Isomer.lock"), "{}\n");
      const config = { ...workspaceConfig, rootDir: root };
      const deviceScope = yield* resolveLockScope(device, config);
      expect(deviceScope).toEqual({
        kind: "standalone",
        targetDir: device,
        lockPath: path.join(device, "Isomer.lock"),
      });
      const deviceSubdirScope = yield* resolveLockScope(deviceConfig, config);
      expect(deviceSubdirScope).toEqual({
        kind: "standalone",
        targetDir: deviceConfig,
        lockPath: path.join(device, "Isomer.lock"),
      });
      const outsideScope = yield* resolveLockScope(outside, config);
      expect(outsideScope).toEqual({
        kind: "standalone",
        targetDir: outside,
        lockPath: path.join(outside, "Isomer.lock"),
      });
      const excludedMember = yield* resolveLockScope(deviceConfig, {
        ...config,
        members: ["apps/*"],
        exclude: ["apps/device-*"],
      });
      expect(excludedMember).toEqual({
        kind: "standalone",
        targetDir: deviceConfig,
        lockPath: path.join(device, "Isomer.lock"),
      });
    }),
  );

  Testing.effect(
    "rejects undeclared in-root directories and nested locks under excluded roots",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* Testing.temporaryDirectory;
        const docs = path.join(root, "docs");
        const device = path.join(root, "apps", "device-demo");
        const deviceConfig = path.join(device, "mise-config");
        yield* fs.makeDirectory(docs, { recursive: true });
        yield* fs.makeDirectory(deviceConfig, { recursive: true });
        yield* fs.writeFileString(path.join(device, "Isomer.lock"), "{}\n");
        yield* fs.writeFileString(path.join(deviceConfig, "Isomer.lock"), "{}\n");
        const config = { ...workspaceConfig, rootDir: root };
        for (const target of [docs, path.join(root, "vendor", "standalone")]) {
          const failure = yield* Effect.flip(resolveLockScope(target, config));
          expect(failure._tag).toBe("LockScopeError");
          expect(failure).toMatchObject({ reason: "InvalidScope" });
          if (failure._tag === "LockScopeError")
            expect(failure.detail).toContain("neither a member nor excluded");
        }
        const conflict = yield* Effect.flip(resolveLockScope(deviceConfig, config));
        expect(conflict._tag).toBe("NestedLockConflict");
        expect(conflict).toMatchObject({
          reason: "NestedLockConflict",
          targetDir: deviceConfig,
          nestedLock: path.join(deviceConfig, "Isomer.lock"),
          workspaceRoot: device,
          lockPath: path.join(device, "Isomer.lock"),
        });
      }),
  );

  Testing.effect("rejects an empty explicit lock override", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(
        resolveLockScope("/unused", workspaceConfig, { lockOverride: "" }),
      );
      expect(failure._tag).toBe("LockScopeError");
      expect(failure).toMatchObject({ reason: "InvalidScope" });
    }),
  );
});
