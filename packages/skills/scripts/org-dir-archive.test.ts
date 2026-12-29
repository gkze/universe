/**
 * Archive extraction and traversal-safety tests for `org-dir`.
 */
import type { ArchiveTool, CommandRunner } from "#org-dir-archive";
import {
  archiveEntryLines,
  archiveFormatOf,
  createArchiveTool,
  extractArchive,
  inspectArchive,
  validateArchiveMembers,
} from "#org-dir-archive";
import { chmod, mkdir, symlink } from "node:fs/promises";
import { cli, withTempDir, writeFixtureFile, writePlan } from "#org-dir-test-helpers";
import { describe, test } from "node:test";
import { err, execOutput, isErr, isOk, ok, okVoid } from "#org-dir-result";
import type { CommandArgv } from "#org-dir-result";
import assert from "node:assert/strict";
import path from "node:path";
import { pathExists } from "#org-dir-guard";

void describe("org-dir archives", () => {
  void test("archiveEntryLines strips zip headers/trailers and keeps tar entries", () => {
    assert.deepEqual(
      archiveEntryLines(
        [
          "Archive:  bundle.zip",
          "Zip file size: 120 bytes, number of entries: 1",
          "-rw-r--r--  3.0 unx       10 tx defN 26-Dec-05 10:00 hello.txt",
          "1 file, 10 bytes uncompressed, 12 bytes compressed:  -20.0%",
        ],
        "zip",
      ),
      ["-rw-r--r--  3.0 unx       10 tx defN 26-Dec-05 10:00 hello.txt"],
    );
    assert.deepEqual(archiveEntryLines(["-rw-r--r-- 0/0 10 2026-12-05 hello.txt", ""], "tar"), [
      "-rw-r--r-- 0/0 10 2026-12-05 hello.txt",
    ]);
    assert.equal(archiveFormatOf("bundle.ZIP"), "zip");
    assert.equal(archiveFormatOf("bundle.tar.gz"), "tar");
  });

  void test("validateArchiveMembers rejects traversal and absolute paths in-process", () => {
    const valid = validateArchiveMembers(["docs/a.txt", "docs/sub/b.txt"], "/tmp/out");
    assert.equal(isOk(valid), true);
    const badCases = ["../escape.txt", "/etc/passwd", String.raw`C:\Windows\win.ini`, "a/../../b"];
    const results = badCases.map((member) => validateArchiveMembers([member], "/tmp/out"));
    assert.equal(
      results.every((res) => isErr(res) && res.error.message.includes("unsafe archive member")),
      true,
    );
  });

  void test("both listing formats refuse unexpected entry kinds at any position", async () => {
    const checks: Promise<boolean>[] = [];
    for (const format of ["tar", "zip"] as const) {
      const target = { archive: `fixture.${format}`, destination: "/tmp/out", format };
      for (const kind of ["-", "d", "l", "h", "p", "s", "c", "b", "?"]) {
        for (const position of [0, 1, 2]) {
          const entries = ["-rw-r--r-- one", "drwxr-xr-x two"];
          entries.splice(position, 0, `${kind}rw-r--r-- three`);
          const lines =
            format === "tar"
              ? entries
              : ["Archive: fixture", "Zip file size: 123", ...entries, "Total"];
          checks.push(
            inspectArchive(target, {
              listNames: () => Promise.resolve(ok(["one", "two", "three"])),
              listEntries: () => Promise.resolve(ok(lines)),
              extract: () => Promise.resolve(okVoid),
            }).then((result) => isOk(result) === (kind === "-" || kind === "d")),
          );
        }
      }
    }
    const results = await Promise.all(checks);
    assert.ok(results.every(Boolean));
  });

  void test("createArchiveTool dispatches unzip/tar via fake runner in-process", async () => {
    const calls: CommandArgv[] = [];
    const fakeRunner: CommandRunner = (argv) => {
      calls.push(argv);
      if (argv[0] === "unzip" && argv[1] === "-Z1") {
        return Promise.resolve(ok("hello.txt\n"));
      }
      if (argv[0] === "unzip" && argv[1] === "-Z") {
        return Promise.resolve(
          ok(
            [
              "Archive:  bundle.zip",
              "Zip file size: 120 bytes, number of entries: 1",
              "-rw-r--r--  3.0 unx       10 tx defN 26-Dec-05 10:00 hello.txt",
              "1 file, 10 bytes uncompressed, 12 bytes compressed:  -20.0%",
            ].join("\n"),
          ),
        );
      }
      return Promise.resolve(ok(""));
    };
    const outcome = await inspectArchive(
      { archive: "/tmp/bundle.zip", destination: "/tmp/out", format: "zip" },
      createArchiveTool(fakeRunner),
    );
    assert.equal(isOk(outcome), true);
    assert.deepEqual(calls, [
      ["unzip", "-Z1", "/tmp/bundle.zip"],
      ["unzip", "-Z", "/tmp/bundle.zip"],
    ]);
  });

  void test("inspectArchive rejects symlink entries via fake ArchiveTool", async () => {
    const fakeTool: ArchiveTool = {
      extract: () => Promise.resolve(okVoid),
      listEntries: () => Promise.resolve(ok(["lrwxr-xr-x 0/0 0 2026-12-05 sym -> /etc/hosts"])),
      listNames: () => Promise.resolve(ok(["sym"])),
    };
    const outcome = await inspectArchive(
      { archive: "/tmp/sym.tar", destination: "/tmp/out", format: "tar" },
      fakeTool,
    );
    assert.equal(isErr(outcome), true);
    if (isErr(outcome)) {
      assert.ok(outcome.error.message.includes("unsupported entry type"));
    }
  });

  void test("extractArchive preserves primary error and reports staging cleanup failure", () =>
    withTempDir(async (root) => {
      const parent = path.join(root, "locked");
      await mkdir(parent, { recursive: true });
      const fakeTool: ArchiveTool = {
        extract: async () => {
          await chmod(parent, 0o500);
          return err({ _tag: "IoError", message: "tar failed: corrupt stream" });
        },
        listEntries: () => Promise.resolve(ok(["-rw-r--r-- 0/0 10 2026-12-05 hello.txt"])),
        listNames: () => Promise.resolve(ok(["hello.txt"])),
      };
      try {
        const outcome = await extractArchive(
          path.join(root, "bad.tar"),
          path.join(parent, "out"),
          fakeTool,
        );
        assert.equal(isErr(outcome), true);
        if (isErr(outcome)) {
          assert.ok(outcome.error.message.includes("tar failed: corrupt stream"));
          assert.ok(outcome.error.message.includes("cleanup of staging dir"));
        }
      } finally {
        await chmod(parent, 0o700);
      }
    }));

  void test("extract + quarantine plans validate, execute, and verify cleanly", () =>
    withTempDir((root) =>
      withTempDir(async (staging) => {
        await writeFixtureFile(path.join(staging, "hello.txt"), "archive payload");
        const archive = path.join(root, "bundle.tar.gz");
        assert.equal(
          isOk(await execOutput(["tar", "-czf", archive, "-C", staging, "hello.txt"])),
          true,
        );
        const outDir = path.join(root, "Unpacked");
        const qDst = path.join(root, ".org-dir", "2026-12-05", "quarantine", "bundle.tar.gz");
        const planPath = await writePlan(root, [
          `extract\t${archive}\t${outDir}\tunpack bundle\t-`,
          `quarantine\t${archive}\t${qDst}\tarchive unpacked\t-`,
        ]);
        const applied = await cli(["apply", root, "--plan", planPath, "--yes"]);
        assert.equal(applied.exitCode, 0);
        assert.equal(await pathExists(path.join(outDir, "hello.txt")), true);
        assert.equal(await pathExists(qDst), true);
        const verified = await cli(["verify", root, "--plan", planPath]);
        assert.equal(verified.exitCode, 0);
      }),
    ));

  void test("extract rejects zip-slip traversal and symlink archives", () =>
    withTempDir((root) =>
      withTempDir(async (staging) => {
        const sub = path.join(staging, "sub");
        await mkdir(sub, { recursive: true });
        await writeFixtureFile(path.join(staging, "escape.txt"), "pwn");
        const badZip = path.join(root, "slip.zip");
        assert.equal(
          isOk(await execOutput(["zip", "-q", badZip, "../escape.txt"], { cwd: sub })),
          true,
        );
        await symlink("/etc/hosts", path.join(staging, "sym"));
        const symTar = path.join(root, "sym.tar");
        assert.equal(isOk(await execOutput(["tar", "-cf", symTar, "-C", staging, "sym"])), true);
        const planPath = await writePlan(root, [
          `extract\t${badZip}\t${path.join(root, "OutZip")}\tzip slip\t-`,
          `extract\t${symTar}\t${path.join(root, "OutTar")}\tsymlink tar\t-`,
        ]);
        const applied = await cli(["apply", root, "--plan", planPath, "--yes"]);
        assert.notEqual(applied.exitCode, 0);
        assert.ok(applied.stdout.includes("applied: 0  blocked/failed: 2"));
        assert.equal(await pathExists(path.join(root, "escape.txt")), false);
      }),
    ));

  void test("blocks root/records [suffix] escapes, extract modes, and opaque bundle subdirs", () =>
    withTempDir((root) =>
      withTempDir(async (staging) => {
        await writeFixtureFile(path.join(staging, "secret.txt"), "top secret");
        const archive = path.join(root, "creds.tar.gz");
        assert.equal(
          isOk(await execOutput(["tar", "-czf", archive, "-C", staging, "secret.txt"])),
          true,
        );
        const doc = await writeFixtureFile(path.join(root, "doc.pdf"), "pdf");
        const planPath = await writePlan(root, [
          `move\t${doc}\t${root}\tkeep [suffix]\t-`,
          `quarantine\t${doc}\t${path.join(root, ".org-dir")}\tq [suffix]\t-`,
          `extract\t${archive}\t${path.join(root, "Vault")}\tcreds\t600`,
        ]);
        const dry = await cli(["apply", root, "--plan", planPath]);
        assert.equal(dry.exitCode, 0);
        assert.ok(dry.stdout.includes("executable: 0  blocked: 3"));
        assert.ok(dry.stdout.includes("destination outside the target root"));
        assert.ok(dry.stdout.includes("quarantine destination outside"));
        assert.ok(dry.stdout.includes("mode is not supported for extract"));

        const appSubdir = path.join(root, "Example.app", "Contents", "Resources");
        await mkdir(appSubdir, { recursive: true });
        const guarded = await cli(["guard", appSubdir]);
        assert.notEqual(guarded.exitCode, 0);
        assert.ok(guarded.out.includes("opaque bundle or image (.app)"));
      }),
    ));

  void test("verify accepts extract path reuse and moved directories populated later", () =>
    withTempDir((root) =>
      withTempDir(async (staging) => {
        await writeFixtureFile(path.join(staging, "inner.txt"), "new content");
        const archive = path.join(root, "bundle.tar.gz");
        assert.equal(
          isOk(await execOutput(["tar", "-czf", archive, "-C", staging, "inner.txt"])),
          true,
        );
        const oldPath = await writeFixtureFile(path.join(root, "old"), "old content");
        const dirA = path.join(root, "DirA");
        const dirB = path.join(root, "DirB");
        await mkdir(dirA, { recursive: true });
        const loose = await writeFixtureFile(path.join(root, "loose.txt"), "loose");
        const planPath = await writePlan(root, [
          `move\t${oldPath}\t${path.join(root, "backup")}\tmove aside\t-`,
          `extract\t${archive}\t${oldPath}\treuse vacated path\t-`,
          `move\t${dirA}\t${dirB}\trename dir\t-`,
          `move\t${loose}\t${path.join(dirB, "loose.txt")}\tpopulate moved dir\t-`,
        ]);
        const applied = await cli(["apply", root, "--plan", planPath, "--yes"]);
        assert.equal(applied.exitCode, 0);
        const verified = await cli(["verify", root, "--plan", planPath]);
        assert.equal(verified.exitCode, 0);
      }),
    ));
});
