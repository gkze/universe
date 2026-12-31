import { Effect, FileSystem, Stream } from "effect";
import { ChildProcess } from "effect/process";
import { ProbeError } from "#Schema";
import { Run } from "effected/commands/Run";

// Reviewed arm64 release. Never derive the trust anchor from the installation.
export const digest = "d19f408beec8dc0898e56c85a014f6b7132ee7d63954e1567d3ac9e83d03b3c2";
const parents = ["/", "/private", "/private/var", "/private/var/db"] as const;
export const installed = `/private/var/db/universe-build-volume-${digest}`;

const refuse = (path: string) =>
  Effect.fail(
    new ProbeError({
      message: `Untrusted build-volume helper or parent: ${path}`,
    }),
  );

const checkPath = (path: string, expected: string) =>
  Run.text(
    ChildProcess.make("/usr/bin/stat", ["-f", "%u:%Lp:%HT", path], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  ).pipe(Effect.flatMap((out) => (out.trim() === expected ? Effect.void : refuse(path))));
const protectedParents = Effect.forEach(parents, (path) => checkPath(path, "0:755:Directory"), {
  discard: true,
});

export const verifiedHelper = Effect.gen(function* () {
  yield* protectedParents;
  yield* checkPath(installed, "0:555:Regular File");
  const output = yield* Run.text(
    ChildProcess.make("/usr/bin/shasum", ["-a", "256", installed], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  );
  if (output.trim() !== `${digest}  ${installed}`) {
    return yield* refuse(installed);
  }
  return installed;
});

// The build runs only during provisioning. Read and hash the exact bytes that
// will cross the privilege boundary. Root never opens a caller-supplied file.
export const buildCandidate = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped();
  const binary = `${directory}/Markers`;
  yield* Run.terminal([
    "swiftc",
    "-O",
    "-no-stdlib-rpath",
    "-parse-as-library",
    "-swift-version",
    "6",
    "-warnings-as-errors",
    "-target",
    "arm64-apple-macos14.0",
    "-Xlinker",
    "-reproducible",
    // Keep the deterministic LC_UUID. macOS requires it for privileged execution.
    `${import.meta.dir}/Markers/Markers.swift`,
    "-o",
    binary,
  ]);
  const bytes = yield* fs.readFile(binary);
  const actual = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  if (actual !== digest) {
    return yield* Effect.fail(
      new ProbeError({ message: `Unrecognized build-volume helper SHA-256: ${actual}` }),
    );
  }
  return bytes;
});

const transfer = Effect.fn("BuildVolume.transfer")(function* (path: string, bytes: Uint8Array) {
  const handle = yield* ChildProcess.make("/usr/bin/sudo", ["/usr/bin/tee", path], {
    detached: false,
    stdin: Stream.make(bytes),
    stdout: "ignore",
    stderr: "inherit",
  });
  if ((yield* handle.exitCode) !== 0) {
    yield* Effect.fail(new ProbeError({ message: "Failed to stage build-volume helper" }));
  }
}, Effect.scoped);

export const installHelper = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  yield* protectedParents;
  if (yield* fs.exists(installed)) {
    yield* verifiedHelper;
    return;
  }
  const bytes = yield* buildCandidate;
  const stage = `${installed}.${crypto.randomUUID()}`;
  yield* transfer(stage, bytes).pipe(
    Effect.andThen(
      Run.terminal([
        "/usr/bin/sudo",
        "/usr/bin/install",
        "-S",
        "-o",
        "root",
        "-g",
        "wheel",
        "-m",
        "555",
        stage,
        installed,
      ]),
    ),
    Effect.ensuring(
      Run.terminal(["/usr/bin/sudo", "-n", "/bin/rm", "-f", stage]).pipe(Effect.ignore),
    ),
  );
  yield* verifiedHelper;
}).pipe(Effect.scoped);
