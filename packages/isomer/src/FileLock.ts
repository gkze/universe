/**
 * Shared advisory file locking for Isomer pre-bootstrap build owners.
 * Darwin combines open and advisory locking in one call; Linux opens the
 * descriptor and locks it with flock(2) from the host libc.
 */
import { Data, Effect } from "effect";
import { FFIType, dlopen, read } from "bun:ffi";
import { advisoryLockStrategy, currentHostPlatform } from "#Platform";
// oxlint-disable-next-line import/no-nodejs-modules -- Effect lacks Darwin's atomic shared and exclusive open flags and Linux flock descriptors.
import { constants, open } from "node:fs/promises";

export type LockMode = "shared" | "exclusive";

export class FileLockError extends Data.TaggedError("FileLockError")<{
  readonly cause: unknown;
}> {}

const ownerOnly = 0o600;
const openLockFlags = { shared: 0x10, exclusive: 0x20 } as const;
const flockModes = { shared: 1, exclusive: 2 } as const;
const flockNonBlocking = 4;
const contentionErrno = 11;
const failure = (cause: unknown) => new FileLockError({ cause });

type FileHandle = Awaited<ReturnType<typeof open>>;
export type LockHandle = FileHandle;

const libcSymbols = {
  flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  __errno_location: { args: [], returns: FFIType.ptr },
} as const;
const loadLibc = (library: string) => dlopen(library, libcSymbols).symbols;
type LibcSymbols = ReturnType<typeof loadLibc>;

const muslArchitectures = { arm64: "aarch64", x64: "x86_64" } as const;
type MuslArchitecture = keyof typeof muslArchitectures;
const isMuslArchitecture = (arch: string): arch is MuslArchitecture =>
  Object.hasOwn(muslArchitectures, arch);
const libcCandidates = (arch: string): readonly string[] => {
  const standard = ["libc.so.6", "libc.so"];
  if (!isMuslArchitecture(arch)) return standard;

  const musl = muslArchitectures[arch];
  return [
    ...standard,
    `libc.musl-${musl}.so.1`,
    `/lib/libc.musl-${musl}.so.1`,
    `/lib/ld-musl-${musl}.so.1`,
  ];
};
const libcCandidate = (library: string) =>
  Effect.try({
    try: () => loadLibc(library),
    catch: (cause) =>
      failure(`Isomer Linux file locking requires libc flock(2) from ${library}: ${String(cause)}`),
  });
const loadLinuxLibc = Effect.gen(function* () {
  const spec = yield* currentHostPlatform.pipe(Effect.mapError(failure));
  return yield* Effect.firstSuccessOf(
    libcCandidates(spec.arch).map((library) => libcCandidate(library)),
  );
});
// Load libc once per process. A missing flock(2) must fail rather than
// degrade to lock-free coordination.
const libcState: { cached?: Effect.Effect<LibcSymbols, FileLockError> } = {};
const linuxLibc = Effect.gen(function* () {
  const existing = libcState.cached;
  if (existing !== undefined) return yield* existing;

  const cached = yield* Effect.cached(loadLinuxLibc);
  libcState.cached = cached;
  return yield* cached;
});

const flockOwner = (handle: FileHandle, mode: LockMode) =>
  Effect.gen(function* () {
    const libc = yield* linuxLibc;
    // oxlint-disable-next-line eslint/no-bitwise -- flock(2) combines the mode and non-blocking flag.
    const operation = flockModes[mode] | flockNonBlocking;
    if (libc.flock(handle.fd, operation) !== 0) {
      // oxlint-disable-next-line eslint/no-underscore-dangle -- glibc exposes its thread-local errno as __errno_location.
      const location = libc.__errno_location();
      const errno = location === null ? undefined : read.i32(location);
      const detail = errno ?? "unknown";
      const code = errno === contentionErrno ? "EAGAIN" : `ERRNO_${detail}`;
      yield* failure(Object.assign(new Error(`flock(2) failed with errno ${detail}`), { code }));
    }
  });

export const releaseLock = (handle: LockHandle): Effect.Effect<void> =>
  Effect.promise(handle.close.bind(handle)).pipe(Effect.ignore);

// A read-only open can lock a directory on Darwin; Linux locks the
// descriptor before validation. Release the descriptor on any failure.
const validateRegularFile = (handle: FileHandle, message: string) =>
  Effect.tryPromise({ try: handle.stat.bind(handle, {}), catch: failure }).pipe(
    Effect.filterOrFail(
      (info) => info.isFile(),
      () => failure(message),
    ),
  );

const openHandle = (file: string, flags: number) =>
  Effect.tryPromise({
    try: open.bind(undefined, file, flags, ownerOnly),
    catch: failure,
  });

export const acquireFileLock = Effect.fn("FileLock.acquire")(function* (
  file: string,
  mode: LockMode,
  regularFileMessage: string,
) {
  const spec = yield* currentHostPlatform.pipe(Effect.mapError(failure));
  const strategy = advisoryLockStrategy(spec);
  if (strategy.kind === "darwin-o-lock") {
    const flags =
      // oxlint-disable-next-line eslint/no-bitwise -- Darwin combines open and advisory locking in one system call.
      (mode === "shared" ? constants.O_RDONLY : constants.O_RDWR) |
      constants.O_CREAT |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK |
      openLockFlags[mode];
    const handle = yield* openHandle(file, flags);
    return yield* validateRegularFile(handle, regularFileMessage).pipe(
      Effect.as(handle),
      Effect.onError(() => releaseLock(handle)),
    );
  }
  const flags =
    // oxlint-disable-next-line eslint/no-bitwise -- Linux opens the descriptor before flock(2).
    (mode === "shared" ? constants.O_RDONLY : constants.O_RDWR) |
    constants.O_CREAT |
    constants.O_NOFOLLOW |
    constants.O_NONBLOCK;
  const handle = yield* openHandle(file, flags);
  return yield* validateRegularFile(handle, regularFileMessage)
    .pipe(Effect.andThen(flockOwner(handle, mode)))
    .pipe(
      Effect.as(handle),
      Effect.onError(() => releaseLock(handle)),
    );
});
