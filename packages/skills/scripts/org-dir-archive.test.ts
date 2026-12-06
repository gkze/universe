/** Archive extraction and traversal-safety tests for `org-dir`. */
import * as Subprocess from "@universe/effect-bun/Subprocess";
import * as Testing from "@universe/effect-bun/Testing";
import { Effect, FileSystem, Path, Stream } from "effect";
import { describe, expect } from "bun:test";
import { ChildProcess } from "effect/process";

const PLAN_HEADER = "action\tsrc\tdst\treason\tmode";

const cli = Effect.fn("cli")(function* (args: readonly string[]) {
  const path = yield* Path.Path;
  const script = path.join(import.meta.dir, "org-dir.ts");
  const handle = yield* ChildProcess.make("bun", [script, ...args], {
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
  return { exitCode: Number(exitCode), stderr, stdout };
}, Effect.scoped);

const writePlan = Effect.fn("writePlan")(function* (root: string, rows: readonly string[]) {
  const path = yield* Path.Path;
  const planFile = path.join(root, ".org-dir", "2026-12-05", "moves.tsv");
  return yield* Testing.writeFile(planFile, [PLAN_HEADER, ...rows].join("\n"));
});

describe("org-dir archives", () => {
  Testing.effect("extract + quarantine plans validate, execute, and verify cleanly", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const staging = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(path.join(staging, "hello.txt"), "archive payload");
      const archive = path.join(root, "bundle.tar.gz");
      yield* Subprocess.output(["tar", "-czf", archive, "-C", staging, "hello.txt"]);
      const outDir = path.join(root, "Unpacked");
      const qDst = path.join(root, ".org-dir", "2026-12-05", "quarantine", "bundle.tar.gz");
      const planPath = yield* writePlan(root, [
        `extract\t${archive}\t${outDir}\tunpack bundle\t-`,
        `quarantine\t${archive}\t${qDst}\tarchive unpacked\t-`,
      ]);
      expect((yield* cli(["apply", root, "--plan", planPath, "--yes"])).exitCode).toBe(0);
      expect(yield* fs.exists(path.join(outDir, "hello.txt"))).toBe(true);
      expect(yield* fs.exists(qDst)).toBe(true);
      expect((yield* cli(["verify", root, "--plan", planPath])).exitCode).toBe(0);
    }),
  );

  Testing.effect("extract rejects zip-slip traversal and symlink archives", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const staging = yield* Testing.temporaryDirectory;
      const sub = path.join(staging, "sub");
      yield* fs.makeDirectory(sub, { recursive: true });
      yield* Testing.writeFile(path.join(staging, "escape.txt"), "pwn");
      const badZip = path.join(root, "slip.zip");
      yield* Subprocess.output(["zip", "-q", badZip, "../escape.txt"], { cwd: sub });
      yield* fs.symlink("/etc/hosts", path.join(staging, "sym"));
      const symTar = path.join(root, "sym.tar");
      yield* Subprocess.output(["tar", "-cf", symTar, "-C", staging, "sym"]);
      const planPath = yield* writePlan(root, [
        `extract\t${badZip}\t${path.join(root, "OutZip")}\tzip slip\t-`,
        `extract\t${symTar}\t${path.join(root, "OutTar")}\tsymlink tar\t-`,
      ]);
      const applied = yield* cli(["apply", root, "--plan", planPath, "--yes"]);
      expect(applied.exitCode).not.toBe(0);
      expect(applied.stdout).toContain("applied: 0  blocked/failed: 2");
      expect(yield* fs.exists(path.join(root, "escape.txt"))).toBe(false);
    }),
  );

  Testing.effect(
    "blocks root/records [suffix] escapes, extract modes, and opaque bundle subdirs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* Testing.temporaryDirectory;
        const staging = yield* Testing.temporaryDirectory;
        yield* Testing.writeFile(path.join(staging, "secret.txt"), "top secret");
        const archive = path.join(root, "creds.tar.gz");
        yield* Subprocess.output(["tar", "-czf", archive, "-C", staging, "secret.txt"]);
        const doc = yield* Testing.writeFile(path.join(root, "doc.pdf"), "pdf");
        const planPath = yield* writePlan(root, [
          `move\t${doc}\t${root}\tkeep [suffix]\t-`,
          `quarantine\t${doc}\t${path.join(root, ".org-dir")}\tq [suffix]\t-`,
          `extract\t${archive}\t${path.join(root, "Vault")}\tcreds\t600`,
        ]);
        const dry = yield* cli(["apply", root, "--plan", planPath]);
        expect(dry.exitCode).toBe(0);
        expect(dry.stdout).toContain("executable: 0  blocked: 3");
        expect(dry.stdout).toContain("destination outside the target root");
        expect(dry.stdout).toContain("quarantine destination outside");
        expect(dry.stdout).toContain("mode is not supported for extract");

        const appSubdir = path.join(root, "Example.app", "Contents", "Resources");
        yield* fs.makeDirectory(appSubdir, { recursive: true });
        const guarded = yield* cli(["guard", appSubdir]);
        expect(guarded.exitCode).not.toBe(0);
        expect(guarded.stdout).toContain("opaque bundle or image (.app)");
      }),
  );

  Testing.effect("verify accepts extract path reuse and moved directories populated later", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* Testing.temporaryDirectory;
      const staging = yield* Testing.temporaryDirectory;
      yield* Testing.writeFile(path.join(staging, "inner.txt"), "new content");
      const archive = path.join(root, "bundle.tar.gz");
      yield* Subprocess.output(["tar", "-czf", archive, "-C", staging, "inner.txt"]);
      const oldPath = yield* Testing.writeFile(path.join(root, "old"), "old content");
      const dirA = path.join(root, "DirA");
      const dirB = path.join(root, "DirB");
      yield* fs.makeDirectory(dirA, { recursive: true });
      const loose = yield* Testing.writeFile(path.join(root, "loose.txt"), "loose");
      const planPath = yield* writePlan(root, [
        `move\t${oldPath}\t${path.join(root, "backup")}\tmove aside\t-`,
        `extract\t${archive}\t${oldPath}\treuse vacated path\t-`,
        `move\t${dirA}\t${dirB}\trename dir\t-`,
        `move\t${loose}\t${path.join(dirB, "loose.txt")}\tpopulate moved dir\t-`,
      ]);
      expect((yield* cli(["apply", root, "--plan", planPath, "--yes"])).exitCode).toBe(0);
      expect((yield* cli(["verify", root, "--plan", planPath])).exitCode).toBe(0);
    }),
  );
});
