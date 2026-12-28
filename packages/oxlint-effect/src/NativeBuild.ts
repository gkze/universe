import { Data, Effect } from "effect";
// oxlint-disable-next-line import/no-nodejs-modules -- Effect does not expose Darwin O_EXLOCK.
import { constants, open } from "node:fs/promises";

class WriterError extends Data.TaggedError("WriterError")<{ readonly message: string }> {}
const exclusive = 0x20;
const ownerOnly = 0o600;
const flags =
  // oxlint-disable-next-line eslint/no-bitwise -- Darwin open(2) locks the descriptor atomically.
  constants.O_RDWR | constants.O_CREAT | constants.O_NONBLOCK | constants.O_NOFOLLOW | exclusive;
export const claim = Effect.fn("oxlint.claim")((root: string) =>
  process.platform === "darwin"
    ? Effect.acquireRelease(
        Effect.tryPromise({
          try: open.bind(undefined, `${root}/writer`, flags, ownerOnly),
          catch: () => new WriterError({ message: "Cannot lock native addon build" }),
        }),
        (handle) => Effect.promise(handle.close.bind(handle)),
      ).pipe(Effect.asVoid)
    : Effect.fail(new WriterError({ message: "Native addon builds require Darwin" })),
);

export const digest = (data: string | Uint8Array): string =>
  `sha256:${new Bun.CryptoHasher("sha256").update(data).digest("hex")}`;
export const signature = (inputs: Readonly<Record<string, string>>): string =>
  digest(
    JSON.stringify(
      Object.entries(inputs).toSorted(([left], [right]) => left.localeCompare(right, "en")),
    ),
  );
