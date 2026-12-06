/** Unit and CLI integration tests for `org-dir`. */
import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path, Stream } from "effect";
import { describe, expect, test } from "bun:test";
import { humanSize, isExcludedName, normalizeStem } from "#org-dir-rules";
import { ChildProcess } from "effect/process";
import { isSymlink } from "#org-dir-guard";

const PLAN_HEADER = "action\tsrc\tdst\treason\tmode";

const cli = Effect.fn("cli")(function* (
  args: readonly string[],
  env?: Readonly<Record<string, string>>,
) {
  const path = yield* Path.Path;
  const script = path.join(import.meta.dir, "org-dir.ts");
  const handle = yield* ChildProcess.make("bun", [script, ...args], {
    ...(env === undefined ? {} : { env }),
    extendEnv: true,
    stderr: "pipe",
    stdin: "ignore",
  });
  const [stdout, stderr, exitCode] = yield* Effect.all(
    [
      Stream.mkString(Stream.decodeText(handle.stdout)),
      Stream.mkString(Stream.decodeText(handle.stderr)),
      handle.exitCode,
    ],
    { concurrency: "unbounded" },
  );
  return { exitCode: Number(exitCode), out: `${stdout}${stderr}`, stderr, stdout };
}, Effect.scoped);

const writePlan = Effect.fn("writePlan")(function* (root: string, rows: readonly string[]) {
  const path = yield* Path.Path;
  const planFile = path.join(root, ".org-dir", "2026-12-05", "moves.tsv");
  return yield* Testing.writeFile(planFile, [PLAN_HEADER, ...rows].join("\n"));
});

const setupFixture = Effect.fn("setupFixture")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const invoice = yield* Testing.writeFile(path.join(root, "invoice.txt"), "identical invoice");
  const invoiceCopy = yield* Testing.writeFile(
    path.join(root, "invoice (1).txt"),
    "identical invoice",
  );
  yield* Testing.writeFile(path.join(root, "report v1.txt"), "version one");
  yield* Testing.writeFile(path.join(root, "report v2.txt"), "version two differs");
  const secret = yield* Testing.writeFile(path.join(root, "creds.txt"), "redacted");
  const link = path.join(root, "link.txt");
  yield* fs.symlink(invoice, link);
  return { invoice, invoiceCopy, link, secret };
});

describe("org-dir", () => {
  test("humanSize, normalizeStem, and case-insensitive isExcludedName", () => {
    expect(humanSize(512)).toBe("512B");
    expect(humanSize(2048)).toBe("2.0K");
    expect(humanSize(5 * 1024 * 1024)).toBe("5.0M");
    expect(normalizeStem("Report_2026-04-01_final (1).pdf")).toBe("report");
    expect(normalizeStem("Contract v2 draft.docx")).toBe("contract");
    expect(isExcludedName("Example.APP")).toBe(true);
    expect(isExcludedName("notes.txt")).toBe(false);
  });

  Testing.effect("guard refuses unsafe/unreadable roots and accepts a normal directory", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      expect((yield* cli(["guard", "/"])).exitCode).not.toBe(0);
      const safe = yield* cli(["guard", root]);
      expect(safe.exitCode).toBe(0);
      expect(safe.stdout).toContain("ok: safe to organize");
      yield* fs.makeDirectory(path.join(root, ".git"));
      expect((yield* cli(["guard", root])).exitCode).not.toBe(0);
      expect((yield* cli(["guard", root, "--allow-project"])).exitCode).toBe(0);
      const unreadable = path.join(root, "no-read");
      yield* fs.makeDirectory(unreadable, { recursive: true });
      yield* fs.chmod(unreadable, 0o300);
      const refused = yield* cli(["guard", unreadable]).pipe(
        Effect.ensuring(fs.chmod(unreadable, 0o700).pipe(Effect.ignore)),
      );
      expect(refused.exitCode).not.toBe(0);
      expect(refused.out).toContain("is not readable");
    }),
  );

  Testing.effect("dupes, versions, dry-run BLOCKED, apply, and verify reconcile cleanly", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const { invoice, invoiceCopy, link, secret } = yield* setupFixture(root);
      expect((yield* cli(["dupes", root])).stdout).toContain("1 byte-identical duplicate groups");
      expect((yield* cli(["versions", root])).stdout).toContain(
        "same-name clusters with differing bytes (versions, keep both): 1",
      );
      const passDir = path.join(root, ".org-dir", "2026-12-05");
      const linkDst = path.join(root, "Finance", "link.txt");
      const planPath = yield* writePlan(root, [
        `move\t${invoice}\t${path.join(root, "Finance", "invoice.txt")}\tcanonical\t-`,
        `quarantine\t${invoiceCopy}\t${path.join(passDir, "quarantine", "invoice (1).txt")}\tdup\t-`,
        `move\t${secret}\t${path.join(root, "Vault", "creds.txt")}\tcredential\t600`,
        `move\t${link}\t${linkDst}\tsymlink blocks\t-`,
      ]);
      const dryRun = yield* cli(["apply", root, "--plan", planPath]);
      expect(dryRun.stdout).toContain("executable: 3  blocked: 1");
      expect(dryRun.stdout).toContain(`BLOCKED  move  ${link} -> ${linkDst}: source is a symlink`);
      const applied = yield* cli(["apply", root, "--plan", planPath, "--yes"]);
      expect(applied.stdout).toContain("applied: 3  blocked/failed: 1");
      expect(yield* isSymlink(link)).toBe(true);
      const verified = yield* cli(["verify", root, "--plan", planPath]);
      expect(verified.exitCode).toBe(0);
      expect(verified.stdout).toContain("verified rows: 3  not applied: 1  problems: 0");
    }),
  );

  Testing.effect("verify detects leftover source files, octal modes, and path reuse", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const src = yield* Testing.writeFile(path.join(root, "secret.txt"), "top secret");
      const dst = path.join(root, "Vault", "secret.txt");
      const planPath = yield* writePlan(root, [
        `move\t${src}\t${dst}\tcredential\t0600`,
        `chmod\t${dst}\t-\tensure 0600\t0600`,
      ]);
      expect((yield* cli(["apply", root, "--plan", planPath, "--yes"])).exitCode).toBe(0);
      expect((yield* cli(["verify", root, "--plan", planPath])).exitCode).toBe(0);
      yield* Testing.writeFile(src, "leftover copy");
      const leftCheck = yield* cli(["verify", root, "--plan", planPath]);
      expect(leftCheck.exitCode).not.toBe(0);
      expect(leftCheck.stdout).toContain("problems: 1");
      yield* fs.remove(src);
      yield* fs.chmod(dst, 0o644);
      const modeCheck = yield* cli(["verify", root, "--plan", planPath]);
      expect(modeCheck.exitCode).not.toBe(0);
      expect(modeCheck.stdout).toContain("problems: 2");
      const fileA = yield* Testing.writeFile(path.join(root, "A.txt"), "old content");
      const oldA = path.join(root, "old-A.txt");
      const newA = yield* Testing.writeFile(path.join(root, "new-A.txt"), "new content");
      const reusePlan = yield* Testing.writeFile(
        path.join(root, ".org-dir", "2026-12-08", "moves.tsv"),
        [
          PLAN_HEADER,
          `move\t${fileA}\t${oldA}\tarchive old A\t-`,
          `move\t${newA}\t${fileA}\tpromote new A\t-`,
          `chmod\t${fileA}\t-\tlock down A\t600`,
        ].join("\n"),
      );
      expect((yield* cli(["apply", root, "--plan", reusePlan, "--yes"])).exitCode).toBe(0);
      expect(yield* fs.readFileString(oldA)).toBe("old content");
      expect(yield* fs.readFileString(fileA)).toBe("new content");
      const reuseVerified = yield* cli(["verify", root, "--plan", reusePlan]);
      expect(reuseVerified.exitCode).toBe(0);
      expect(reuseVerified.stdout).toContain("verified rows: 3  not applied: 0  problems: 0");
    }),
  );

  Testing.effect("suffix collisions preserve existing files and all-blocked --yes fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const existing = yield* Testing.writeFile(path.join(root, "Docs", "a.txt"), "original");
      const incoming = yield* Testing.writeFile(path.join(root, "a.txt"), "incoming");
      const planPath = yield* writePlan(root, [
        `move\t${incoming}\t${existing}\tkeep both [suffix]\t-`,
      ]);
      expect((yield* cli(["apply", root, "--plan", planPath, "--yes"])).exitCode).toBe(0);
      expect(yield* fs.readFileString(existing)).toBe("original");
      expect(yield* fs.readFileString(path.join(root, "Docs", "a (1).txt"))).toBe("incoming");
      expect((yield* cli(["verify", root, "--plan", planPath])).exitCode).toBe(0);
      const blockedPlan = yield* Testing.writeFile(
        path.join(root, ".org-dir", "2026-12-06", "moves.tsv"),
        `${PLAN_HEADER}\nmove\t${path.join(root, "missing.txt")}\t${existing}\tbad\t-`,
      );
      const allBlocked = yield* cli(["apply", root, "--plan", blockedPlan, "--yes"]);
      expect(allBlocked.exitCode).not.toBe(0);
      expect(allBlocked.stdout).toContain("applied: 0  blocked/failed: 1");
    }),
  );

  Testing.effect("malformed plan TSV, bad column counts, and applied log fail closed", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const badPlan = yield* Testing.writeFile(
        path.join(root, ".org-dir", "bad-plan.tsv"),
        "action\tsrc\nmove\t/a\n",
      );
      expect((yield* cli(["apply", root, "--plan", badPlan])).exitCode).not.toBe(0);
      const truncated = yield* Testing.writeFile(
        path.join(root, ".org-dir", "truncated.tsv"),
        `${PLAN_HEADER}\nmove\t/a\t/b\n`,
      );
      const truncRes = yield* cli(["apply", root, "--plan", truncated]);
      expect(truncRes.exitCode).not.toBe(0);
      expect(truncRes.out).toContain("expected 5 columns, got 3");
      const extra = yield* Testing.writeFile(
        path.join(root, ".org-dir", "extra.tsv"),
        `${PLAN_HEADER}\nmove\t/a\t/b\tr\t-\textra\n`,
      );
      const extraRes = yield* cli(["apply", root, "--plan", extra]);
      expect(extraRes.exitCode).not.toBe(0);
      expect(extraRes.out).toContain("expected 5 columns, got 6");
      const badLogPlan = path.join(root, ".org-dir", "bad-log.tsv");
      yield* Testing.writeFile(
        path.join(root, ".org-dir", "bad-log.applied.tsv"),
        `${PLAN_HEADER}\tsize\tstatus\nmove\t/a\t/b\tr\t-\tNaN\tok\n`,
      );
      expect((yield* cli(["verify", root, "--plan", badLogPlan])).exitCode).not.toBe(0);
    }),
  );

  Testing.effect("guard --allow-synced under CloudStorage and inventory symlinks/excluded", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const fakeHome = yield* Testing.temporaryDirectory;
      const target = path.join(fakeHome, "Library", "CloudStorage", "Drive", "Inbox");
      yield* fs.makeDirectory(target, { recursive: true });
      const refused = yield* cli(["guard", target], { HOME: fakeHome });
      expect(refused.exitCode).not.toBe(0);
      expect(refused.out).toContain("--allow-synced");
      expect((yield* cli(["guard", target, "--allow-synced"], { HOME: fakeHome })).exitCode).toBe(
        0,
      );
      const doc = yield* Testing.writeFile(path.join(target, "Docs", "a.txt"), "hi");
      yield* fs.symlink(doc, path.join(target, "Docs", "alias.txt"));
      yield* fs.makeDirectory(path.join(target, "node_modules"), { recursive: true });
      const inv = yield* cli(["inventory", target, "--allow-synced"], { HOME: fakeHome });
      expect(inv.exitCode).toBe(0);
      expect(inv.stdout).toContain("excluded directories (skipped, 1):");
      expect(inv.stdout).toContain("node_modules/");
      expect(inv.stdout).toContain("symlinks (skipped, 1):");
      expect(inv.stdout).toContain("Docs/alias.txt");
    }),
  );

  Testing.effect("bad src/dangling dst blocked; rerun --yes and escaped chmod fail", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const realDir = path.join(root, "RealDir");
      yield* fs.makeDirectory(realDir, { recursive: true });
      const inside = yield* Testing.writeFile(path.join(realDir, "inside.txt"), "data");
      const linkDir = path.join(root, "LinkDir");
      yield* fs.symlink(realDir, linkDir);
      const dangling = path.join(root, "Docs", "dangling.txt");
      yield* fs.makeDirectory(path.dirname(dangling), { recursive: true });
      yield* fs.symlink(path.join(root, "missing.txt"), dangling);
      const planPath = yield* writePlan(root, [
        `move\trelative.txt\t${path.join(root, "Out", "a.txt")}\trelative\t-`,
        `move\t${linkDir}/\t${path.join(root, "Out", "dir")}\ttrailing slash\t-`,
        `move\t${path.join(linkDir, "inside.txt")}\t${path.join(root, "Out", "b.txt")}\tseg\t-`,
        `move\t${inside}\t${dangling}\tdangling\t-`,
      ]);
      expect((yield* cli(["apply", root, "--plan", planPath])).stdout).toContain(
        "executable: 0  blocked: 4",
      );
      expect(yield* isSymlink(dangling)).toBe(true);
      const okPlan = yield* Testing.writeFile(
        path.join(root, ".org-dir", "2026-12-06", "moves.tsv"),
        `${PLAN_HEADER}\nmove\t${inside}\t${path.join(root, "Filed", "inside.txt")}\tok\t-`,
      );
      expect((yield* cli(["apply", root, "--plan", okPlan, "--yes"])).exitCode).toBe(0);
      const rerun = yield* cli(["apply", root, "--plan", okPlan, "--yes"]);
      expect(rerun.exitCode).not.toBe(0);
      expect(rerun.out).toContain("applied log already exists");
      const outside = yield* Testing.temporaryDirectory;
      const extFile = yield* Testing.writeFile(path.join(outside, "ext.txt"), "ext");
      yield* fs.chmod(extFile, 0o600);
      const escPlan = path.join(root, ".org-dir", "2026-12-07", "moves.tsv");
      yield* Testing.writeFile(
        path.join(root, ".org-dir", "2026-12-07", "moves.applied.tsv"),
        `${PLAN_HEADER}\tsize\tstatus\nchmod\t${extFile}\t-\tescape\t600\t0\tok\n`,
      );
      const verified = yield* cli(["verify", root, "--plan", escPlan]);
      expect(verified.exitCode).not.toBe(0);
      expect(verified.stdout).toContain(`PROBLEM  chmod  ${extFile}:`);
      expect(verified.stdout).toContain("problems: 1");
    }),
  );
});
