/**
 * Unit and CLI integration tests for `org-dir`.
 */
import { PLAN_HEADER, cli, withTempDir, writeFixtureFile, writePlan } from "#org-dir-test-helpers";
import { chmod, mkdir, readFile, rm, symlink } from "node:fs/promises";
import { describe, test } from "node:test";
import { findDupes, findVersions } from "#org-dir-dupes";
import { humanSize, isExcludedName, normalizeStem } from "#org-dir-rules";
import type { Hasher } from "#org-dir-guard";
import assert from "node:assert/strict";
import { isSymlink } from "#org-dir-guard";
import { ok } from "#org-dir-result";
import path from "node:path";

const setupFixture = async (root: string) => {
  const invoice = await writeFixtureFile(path.join(root, "invoice.txt"), "identical invoice");
  const invoiceCopy = await writeFixtureFile(
    path.join(root, "invoice (1).txt"),
    "identical invoice",
  );
  await writeFixtureFile(path.join(root, "report v1.txt"), "version one");
  await writeFixtureFile(path.join(root, "report v2.txt"), "version two differs");
  const secret = await writeFixtureFile(path.join(root, "creds.txt"), "redacted");
  const link = path.join(root, "link.txt");
  await symlink(invoice, link);
  return { invoice, invoiceCopy, link, secret };
};

void describe("org-dir", () => {
  void test("humanSize, normalizeStem, and case-insensitive isExcludedName", () => {
    assert.equal(humanSize(512), "512B");
    assert.equal(humanSize(2048), "2.0K");
    assert.equal(humanSize(5 * 1024 * 1024), "5.0M");
    assert.equal(normalizeStem("Report_2026-04-01_final (1).pdf"), "report");
    assert.equal(normalizeStem("Contract v2 draft.docx"), "contract");
    assert.equal(isExcludedName("Example.APP"), true);
    assert.equal(isExcludedName("notes.txt"), false);
  });

  void test("findDupes and findVersions work in-process with a fake Hasher", () =>
    withTempDir(async (root) => {
      const { invoice, invoiceCopy } = await setupFixture(root);
      const fakeHasher: Hasher = {
        sha256File: (filePath) =>
          Promise.resolve(ok(filePath.includes("invoice") ? "aaa111" : `unique:${filePath}`)),
      };
      const dupes = await findDupes(
        { includeRecords: false, minSize: 1, records: ".org-dir", root },
        fakeHasher,
      );
      assert.deepEqual(dupes.groups, [
        { hash: "aaa111", members: [invoiceCopy, invoice].toSorted(), size: 17 },
      ]);
      const versions = await findVersions(
        { includeRecords: false, records: ".org-dir", root },
        fakeHasher,
      );
      assert.equal(versions.differing.length, 1);
      assert.equal(versions.clusters.length, 2);
    }));

  void test("guard refuses unsafe/unreadable roots and accepts a normal directory", () =>
    withTempDir(async (root) => {
      const rootRefusal = await cli(["guard", "/"]);
      assert.notEqual(rootRefusal.exitCode, 0);
      const safe = await cli(["guard", root]);
      assert.equal(safe.exitCode, 0);
      assert.ok(safe.stdout.includes("ok: safe to organize"));
      await mkdir(path.join(root, ".git"));
      const gitRefusal = await cli(["guard", root]);
      assert.notEqual(gitRefusal.exitCode, 0);
      const gitAllowed = await cli(["guard", root, "--allow-project"]);
      assert.equal(gitAllowed.exitCode, 0);
      const unreadable = path.join(root, "no-read");
      await mkdir(unreadable, { recursive: true });
      await chmod(unreadable, 0o300);
      try {
        const refused = await cli(["guard", unreadable]);
        assert.notEqual(refused.exitCode, 0);
        assert.ok(refused.out.includes("is not readable"));
      } finally {
        await chmod(unreadable, 0o700);
      }
    }));

  void test("dupes, versions, dry-run BLOCKED, apply, and verify reconcile cleanly", () =>
    withTempDir(async (root) => {
      const { invoice, invoiceCopy, link, secret } = await setupFixture(root);
      const dupesOut = await cli(["dupes", root]);
      assert.ok(dupesOut.stdout.includes("1 byte-identical duplicate groups"));
      const versionsOut = await cli(["versions", root]);
      assert.ok(
        versionsOut.stdout.includes(
          "same-name clusters with differing bytes (versions, keep both): 1",
        ),
      );
      const passDir = path.join(root, ".org-dir", "2026-12-05");
      const linkDst = path.join(root, "Finance", "link.txt");
      const planPath = await writePlan(root, [
        `move\t${invoice}\t${path.join(root, "Finance", "invoice.txt")}\tcanonical\t-`,
        `quarantine\t${invoiceCopy}\t${path.join(passDir, "quarantine", "invoice (1).txt")}\tdup\t-`,
        `move\t${secret}\t${path.join(root, "Vault", "creds.txt")}\tcredential\t600`,
        `move\t${link}\t${linkDst}\tsymlink blocks\t-`,
      ]);
      const dryRun = await cli(["apply", root, "--plan", planPath]);
      assert.ok(dryRun.stdout.includes("executable: 3  blocked: 1"));
      assert.ok(
        dryRun.stdout.includes(`BLOCKED  move  ${link} -> ${linkDst}: source is a symlink`),
      );
      const applied = await cli(["apply", root, "--plan", planPath, "--yes"]);
      assert.ok(applied.stdout.includes("applied: 3  blocked/failed: 1"));
      assert.equal(await isSymlink(link), true);
      const verified = await cli(["verify", root, "--plan", planPath]);
      assert.equal(verified.exitCode, 0);
      assert.ok(verified.stdout.includes("verified rows: 3  not applied: 1  problems: 0"));
    }));

  void test("verify detects leftover source files, octal modes, and path reuse", () =>
    withTempDir(async (root) => {
      const src = await writeFixtureFile(path.join(root, "secret.txt"), "top secret");
      const dst = path.join(root, "Vault", "secret.txt");
      const planPath = await writePlan(root, [
        `move\t${src}\t${dst}\tcredential\t0600`,
        `chmod\t${dst}\t-\tensure 0600\t0600`,
      ]);
      const firstApply = await cli(["apply", root, "--plan", planPath, "--yes"]);
      assert.equal(firstApply.exitCode, 0);
      const firstVerify = await cli(["verify", root, "--plan", planPath]);
      assert.equal(firstVerify.exitCode, 0);
      await writeFixtureFile(src, "leftover copy");
      const leftCheck = await cli(["verify", root, "--plan", planPath]);
      assert.notEqual(leftCheck.exitCode, 0);
      assert.ok(leftCheck.stdout.includes("problems: 1"));
      await rm(src);
      await chmod(dst, 0o644);
      const modeCheck = await cli(["verify", root, "--plan", planPath]);
      assert.notEqual(modeCheck.exitCode, 0);
      assert.ok(modeCheck.stdout.includes("problems: 2"));
      const fileA = await writeFixtureFile(path.join(root, "A.txt"), "old content");
      const oldA = path.join(root, "old-A.txt");
      const newA = await writeFixtureFile(path.join(root, "new-A.txt"), "new content");
      const reusePlan = await writeFixtureFile(
        path.join(root, ".org-dir", "2026-12-08", "moves.tsv"),
        [
          PLAN_HEADER,
          `move\t${fileA}\t${oldA}\tarchive old A\t-`,
          `move\t${newA}\t${fileA}\tpromote new A\t-`,
          `chmod\t${fileA}\t-\tlock down A\t600`,
        ].join("\n"),
      );
      const reuseApplied = await cli(["apply", root, "--plan", reusePlan, "--yes"]);
      assert.equal(reuseApplied.exitCode, 0);
      assert.equal(await readFile(oldA, "utf8"), "old content");
      assert.equal(await readFile(fileA, "utf8"), "new content");
      const reuseVerified = await cli(["verify", root, "--plan", reusePlan]);
      assert.equal(reuseVerified.exitCode, 0);
      assert.ok(reuseVerified.stdout.includes("verified rows: 3  not applied: 0  problems: 0"));
    }));

  void test("suffix collisions preserve existing files and all-blocked --yes fails", () =>
    withTempDir(async (root) => {
      const existing = await writeFixtureFile(path.join(root, "Docs", "a.txt"), "original");
      const incoming = await writeFixtureFile(path.join(root, "a.txt"), "incoming");
      const planPath = await writePlan(root, [
        `move\t${incoming}\t${existing}\tkeep both [suffix]\t-`,
      ]);
      const applied = await cli(["apply", root, "--plan", planPath, "--yes"]);
      assert.equal(applied.exitCode, 0);
      assert.equal(await readFile(existing, "utf8"), "original");
      assert.equal(await readFile(path.join(root, "Docs", "a (1).txt"), "utf8"), "incoming");
      const verified = await cli(["verify", root, "--plan", planPath]);
      assert.equal(verified.exitCode, 0);
      const blockedPlan = await writeFixtureFile(
        path.join(root, ".org-dir", "2026-12-06", "moves.tsv"),
        `${PLAN_HEADER}\nmove\t${path.join(root, "missing.txt")}\t${existing}\tbad\t-`,
      );
      const allBlocked = await cli(["apply", root, "--plan", blockedPlan, "--yes"]);
      assert.notEqual(allBlocked.exitCode, 0);
      assert.ok(allBlocked.stdout.includes("applied: 0  blocked/failed: 1"));
    }));

  void test("malformed plan TSV, bad column counts, and applied log fail closed", () =>
    withTempDir(async (root) => {
      const badPlan = await writeFixtureFile(
        path.join(root, ".org-dir", "bad-plan.tsv"),
        "action\tsrc\nmove\t/a\n",
      );
      const badRes = await cli(["apply", root, "--plan", badPlan]);
      assert.notEqual(badRes.exitCode, 0);
      const truncated = await writeFixtureFile(
        path.join(root, ".org-dir", "truncated.tsv"),
        `${PLAN_HEADER}\nmove\t/a\t/b\n`,
      );
      const truncRes = await cli(["apply", root, "--plan", truncated]);
      assert.notEqual(truncRes.exitCode, 0);
      assert.ok(truncRes.out.includes("expected 5 columns, got 3"));
      const extra = await writeFixtureFile(
        path.join(root, ".org-dir", "extra.tsv"),
        `${PLAN_HEADER}\nmove\t/a\t/b\tr\t-\textra\n`,
      );
      const extraRes = await cli(["apply", root, "--plan", extra]);
      assert.notEqual(extraRes.exitCode, 0);
      assert.ok(extraRes.out.includes("expected 5 columns, got 6"));
      const dupHeader = await writeFixtureFile(
        path.join(root, ".org-dir", "dup-header.tsv"),
        `${PLAN_HEADER}\taction\nmove\t/a\t/b\tr\t-\tchmod\n`,
      );
      const dupHeaderRes = await cli(["apply", root, "--plan", dupHeader]);
      assert.notEqual(dupHeaderRes.exitCode, 0);
      assert.ok(dupHeaderRes.out.includes("duplicate columns: action"));
      const badLogPlan = path.join(root, ".org-dir", "bad-log.tsv");
      await writeFixtureFile(
        path.join(root, ".org-dir", "bad-log.applied.tsv"),
        `${PLAN_HEADER}\tsize\tstatus\nmove\t/a\t/b\tr\t-\tNaN\tok\n`,
      );
      const badLogRes = await cli(["verify", root, "--plan", badLogPlan]);
      assert.notEqual(badLogRes.exitCode, 0);
    }));

  void test("guard --allow-synced under CloudStorage and inventory symlinks/excluded", () =>
    withTempDir(async (fakeHome) => {
      const target = path.join(fakeHome, "Library", "CloudStorage", "Drive", "Inbox");
      await mkdir(target, { recursive: true });
      const refused = await cli(["guard", target], { HOME: fakeHome });
      assert.notEqual(refused.exitCode, 0);
      assert.ok(refused.out.includes("--allow-synced"));
      const allowed = await cli(["guard", target, "--allow-synced"], { HOME: fakeHome });
      assert.equal(allowed.exitCode, 0);
      const doc = await writeFixtureFile(path.join(target, "Docs", "a.txt"), "hi");
      await symlink(doc, path.join(target, "Docs", "alias.txt"));
      await mkdir(path.join(target, "node_modules"), { recursive: true });
      const inv = await cli(["inventory", target, "--allow-synced"], { HOME: fakeHome });
      assert.equal(inv.exitCode, 0);
      assert.ok(inv.stdout.includes("excluded directories (skipped, 1):"));
      assert.ok(inv.stdout.includes("node_modules/"));
      assert.ok(inv.stdout.includes("symlinks (skipped, 1):"));
      assert.ok(inv.stdout.includes("Docs/alias.txt"));
    }));

  void test("bad src/dangling dst blocked; rerun --yes and escaped chmod fail", () =>
    withTempDir(async (root) => {
      const realDir = path.join(root, "RealDir");
      await mkdir(realDir, { recursive: true });
      const inside = await writeFixtureFile(path.join(realDir, "inside.txt"), "data");
      const linkDir = path.join(root, "LinkDir");
      await symlink(realDir, linkDir);
      const dangling = path.join(root, "Docs", "dangling.txt");
      await mkdir(path.dirname(dangling), { recursive: true });
      await symlink(path.join(root, "missing.txt"), dangling);
      const planPath = await writePlan(root, [
        `move\trelative.txt\t${path.join(root, "Out", "a.txt")}\trelative\t-`,
        `move\t${linkDir}/\t${path.join(root, "Out", "dir")}\ttrailing slash\t-`,
        `move\t${path.join(linkDir, "inside.txt")}\t${path.join(root, "Out", "b.txt")}\tseg\t-`,
        `move\t${inside}\t${dangling}\tdangling\t-`,
        `chmod\t${inside}\t${path.join(root, "Out", "c.txt")}\tbad chmod dst\t600`,
      ]);
      const dryRun = await cli(["apply", root, "--plan", planPath]);
      assert.ok(dryRun.stdout.includes("executable: 0  blocked: 5"));
      assert.ok(dryRun.stdout.includes("destination is not supported for chmod"));
      assert.equal(await isSymlink(dangling), true);
      const okPlan = await writeFixtureFile(
        path.join(root, ".org-dir", "2026-12-06", "moves.tsv"),
        `${PLAN_HEADER}\nmove\t${inside}\t${path.join(root, "Filed", "inside.txt")}\tok\t-`,
      );
      const okApply = await cli(["apply", root, "--plan", okPlan, "--yes"]);
      assert.equal(okApply.exitCode, 0);
      const rerun = await cli(["apply", root, "--plan", okPlan, "--yes"]);
      assert.notEqual(rerun.exitCode, 0);
      assert.ok(rerun.out.includes("applied log already exists"));
      await withTempDir(async (outside) => {
        const extFile = await writeFixtureFile(path.join(outside, "ext.txt"), "ext");
        await chmod(extFile, 0o600);
        const escPlan = path.join(root, ".org-dir", "2026-12-07", "moves.tsv");
        await writeFixtureFile(
          path.join(root, ".org-dir", "2026-12-07", "moves.applied.tsv"),
          `${PLAN_HEADER}\tsize\tstatus\nchmod\t${extFile}\t-\tescape\t600\t0\tok\n`,
        );
        const verified = await cli(["verify", root, "--plan", escPlan]);
        assert.notEqual(verified.exitCode, 0);
        assert.ok(verified.stdout.includes(`PROBLEM  chmod  ${extFile}:`));
        assert.ok(verified.stdout.includes("problems: 1"));
      });
    }));
});
