/**
 * Coordinate Build, Bindings, and native readers with host file locks.
 * Bind the native products and Effect modules in one receipt. Only a build
 * can authorize new native bytes. Each reader checks the products it uses.
 */
import { Data, Effect, Equal, FileSystem, Option, Schedule, Schema } from "effect";
import { FFIType, dlopen, read } from "bun:ffi";
import { advisoryLockStrategy, currentHostPlatform, sharedLibraryPath } from "#Platform";
// oxlint-disable-next-line import/no-nodejs-modules -- Effect lacks Darwin's atomic shared and exclusive open flags and Linux flock descriptors.
import { constants, open } from "node:fs/promises";
import { AtomicFile } from "effected/files/AtomicFile";

export class OwnershipError extends Data.TaggedError("OwnershipError")<{
  readonly cause: unknown;
}> {
  public override get message(): string {
    return typeof this.cause === "string" ? this.cause : "Cannot acquire Isomer build ownership";
  }
}

const locks = { shared: 0x10, exclusive: 0x20 } as const;
const flockLocks = { shared: 1, exclusive: 2 } as const;
const flockNonBlocking = 4;
const contentionErrno = 11;
type Lock = keyof typeof locks;
type FileHandle = Awaited<ReturnType<typeof open>>;
const ownerOnly = 0o600;
const failure = (cause: unknown) => new OwnershipError({ cause });
const close = (owner: FileHandle) => Effect.promise(owner.close.bind(owner));

// A read-only open can lock a directory on Darwin. Check the locked
// descriptor and release it before any retry if validation fails.
const validate = (owner: FileHandle) =>
  Effect.tryPromise({ try: owner.stat.bind(owner, {}), catch: failure }).pipe(
    Effect.filterOrFail(
      (info) => info.isFile(),
      () => failure("Isomer build owner must be a regular file"),
    ),
    Effect.onError(() => close(owner)),
  );

const libcSymbols = {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
} as const;

// Load libc once per process. A missing flock(2) must fail rather than
// degrade to lock-free coordination.
const linuxLibc = Effect.runSync(
  Effect.cached(
    Effect.try({
      try: () => dlopen("libc.so.6", libcSymbols).symbols,
      catch: (cause) =>
        failure(`Isomer Linux file locking requires libc flock(2): ${String(cause)}`),
    }),
  ),
);

const flockOwner = (handle: FileHandle, mode: Lock) =>
  Effect.gen(function* () {
    const libc = yield* linuxLibc;
    // oxlint-disable-next-line eslint/no-bitwise -- flock(2) combines the mode and non-blocking flag.
    const operation = flockLocks[mode] | flockNonBlocking;
    if (libc.flock(handle.fd, operation) !== 0) {
      // oxlint-disable-next-line eslint/no-underscore-dangle -- glibc exposes its thread-local errno as __errno_location.
      const location = libc.__errno_location();
      const errno = location === null ? undefined : read.i32(location);
      const detail = errno ?? "unknown";
      const code = errno === contentionErrno ? "EAGAIN" : `ERRNO_${detail}`;
      yield* failure(Object.assign(new Error(`flock(2) failed with errno ${detail}`), { code }));
    }
  });

const openLocked = Effect.fn("Isomer.openLocked")(function* (build: string, mode: Lock) {
  const spec = yield* currentHostPlatform;
  const strategy = advisoryLockStrategy(spec);
  const file = `${build}/owner`;
  if (strategy.kind === "darwin-o-lock") {
    const flags =
      // oxlint-disable-next-line eslint/no-bitwise -- Darwin combines open and advisory locking in one system call.
      (mode === "shared" ? constants.O_RDONLY : constants.O_RDWR) |
      constants.O_CREAT |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK |
      locks[mode];
    return yield* Effect.tryPromise({
      try: open.bind(undefined, file, flags, ownerOnly),
      catch: failure,
    });
  }
  const flags =
    // oxlint-disable-next-line eslint/no-bitwise -- Linux opens the descriptor before flock(2).
    (mode === "shared" ? constants.O_RDONLY : constants.O_RDWR) |
    constants.O_CREAT |
    constants.O_NOFOLLOW |
    constants.O_NONBLOCK;
  const handle = yield* Effect.tryPromise({
    try: open.bind(undefined, file, flags, ownerOnly),
    catch: failure,
  });
  return yield* flockOwner(handle, mode).pipe(
    Effect.as(handle),
    Effect.onError(() => close(handle)),
  );
});

// Keep the descriptor open through validation and activation. A waiting
// fiber may cancel without occupying a thread in a blocking open(2) or flock(2).
export const tryClaim = Effect.fn("Isomer.tryClaim")(function* (build: string, mode: Lock) {
  return yield* Effect.acquireRelease(openLocked(build, mode).pipe(Effect.tap(validate)), close);
});

export const claim = (build: string, mode: Lock): ReturnType<typeof tryClaim> =>
  tryClaim(build, mode).pipe(
    Effect.retry({
      schedule: Schedule.spaced("25 millis"),
      // Limit cumulative retry delays to the independent build budget.
      times: 36_000,
      while: ({ cause }) => cause instanceof Error && "code" in cause && cause.code === "EAGAIN",
    }),
  );

const digest = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const stamp = Schema.fromJsonString(
  Schema.Struct({ abi: digest, engine: digest, emitter: digest, modules: digest }),
);
const decode = Schema.decodeOption(stamp, { onExcessProperty: "error" });
const encode = Schema.encodeEffect(stamp);
const incomplete = () =>
  failure("Incomplete Isomer generation. Rebuild with mise run isomer:build.");

// A link cannot supply a product or its evidence, even if its target has
// the expected bytes. Keep permission and I/O errors distinct from absence.
const regular = Effect.fn("Isomer.regular")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.lstat(file).pipe(
    Effect.flatMap(({ type }) => (type === "File" ? fs.readFile(file) : Effect.void)),
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.void,
    ),
  );
});

// Fixed-size digests preserve file boundaries without loading generated code.
const witness = Effect.fn("Isomer.witness")(function* (...files: readonly string[]) {
  const group = new Bun.SHA256();
  for (const file of files) {
    const bytes = yield* regular(file);
    if (bytes === undefined) {
      return yield* Effect.void;
    }
    group.update(Bun.SHA256.hash(bytes, "hex"));
  }
  return group.digest("hex");
});

const readStamp = Effect.fn("Isomer.readStamp")(function* (file: string) {
  const bytes = yield* regular(file);
  if (bytes === undefined) {
    return yield* Effect.void;
  }
  return Option.getOrUndefined(decode(new TextDecoder().decode(bytes)));
});

const regenerate = "mise run isomer:bindings";
export const origins = {
  service: {
    source: "packages/isomer/src/entry.blood",
    purpose: "Expose Blood calls and buffer schemas to Frame and its Evaluate worker.",
    regenerate,
  },
  schema: {
    source: "packages/isomer/src/protocol.blood",
    purpose:
      "Give Protocol, Rules, and Declaration the runtime schemas and types exported by Blood.",
    regenerate,
  },
} as const;

export const output = `${import.meta.dir}/Native.ts`;
export const schema = `${import.meta.dir}/Schema.ts`;

const library = Effect.fn("Isomer.library")(function* (directory: string) {
  const spec = yield* currentHostPlatform;
  return yield* witness(`${directory}/isomer.h`, sharedLibraryPath(directory, spec));
});
const modules = witness(output, schema);

const nativeProducts = Effect.fn("Isomer.nativeProducts")(function* (directory: string) {
  const abi = yield* library(directory);
  const engine = yield* witness(`${directory}/engine`);
  const emitter = yield* witness(`${directory}/blood-effect`);
  if (abi === undefined || engine === undefined || emitter === undefined) {
    return yield* incomplete();
  }
  return { abi, engine, emitter };
});

// Build supplies a candidate only after bootstrap verifies all four products,
// including on a no-op build. A bindings-only request must prove their identity
// before either generation strategy can invoke an executable.
export const bindingInputs = Effect.fn("Isomer.bindingInputs")(function* (
  build: string,
  { candidate, check }: { readonly candidate: string | undefined; readonly check: boolean },
) {
  const directory = candidate ?? `${build}/current`;
  const file = `${build}/binding-seed`;
  const prior = yield* readStamp(file);
  const { abi, engine, emitter } = yield* nativeProducts(directory);
  const trusted = prior !== undefined && prior.modules === (yield* modules);
  if (
    candidate === undefined &&
    (prior?.abi !== abi ||
      prior.engine !== engine ||
      prior.emitter !== emitter ||
      (check && !trusted))
  ) {
    return yield* incomplete();
  }
  // Keep the verified native digests through publication. Only the generated
  // modules may have changed while the owner held the lock.
  const certify = Effect.gen(function* () {
    const generated = yield* modules.pipe(
      Effect.filterOrFail((value) => value !== undefined, incomplete),
    );
    const next = { abi, engine, emitter, modules: generated };
    if (!Equal.equals(next, prior)) {
      yield* AtomicFile.write(file, yield* encode(next), { links: "replace" });
    }
  });
  return { directory, trusted, certify };
});

const root = `${import.meta.dir}/../.build`;
const current = `${root}/current`;
const managed = Effect.gen(function* () {
  yield* claim(root, "shared");
  const prior = yield* readStamp(`${root}/binding-seed`);
  if (
    prior === undefined ||
    prior.abi !== (yield* library(current)) ||
    prior.modules !== (yield* modules)
  ) {
    return yield* incomplete();
  }
  return prior;
});

export const reader = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  // A library-only installation has a fixed directory and no build owner.
  if ((yield* fs.lstat(current)).type !== "Directory") {
    yield* managed;
  }
});

export const enginePath = Effect.gen(function* () {
  const prior = yield* managed;
  const directory = yield* (yield* FileSystem.FileSystem).realPath(current);
  const path = `${directory}/engine`;
  if (prior.engine !== (yield* witness(path))) {
    return yield* incomplete();
  }
  return path;
});
