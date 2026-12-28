import { Effect, Schema } from "effect";
import type { VolumeIdentity, VolumeSpec } from "#Schema";
import { ChildProcess } from "effect/process";
import { ProbeError } from "#Schema";
import { Run } from "effected/commands/Run";
import { assertMounted } from "#Identity";
import { verifiedHelper } from "#Helper";

// Retain the terminal for sudo's credential cache. Only stdout is the protocol.
const capture = Effect.fn("BuildVolume.capture")(function* (argv: readonly [string, ...string[]]) {
  const [command, ...args] = argv;
  return yield* Run.text(
    ChildProcess.make(command, args, {
      detached: false,
      extendEnv: true,
      stdin: "inherit",
      stderr: "inherit",
    }),
    { trim: false },
  );
});

type Operation =
  | "events"
  | "inspect"
  | "metadata"
  | "owner"
  | "hide"
  | "disable"
  | "erase"
  | "exclude";
type Request = {
  readonly operation: Operation;
  readonly argument: string;
};
export class UnverifiedMarker extends Schema.TaggedError<UnverifiedMarker>()("UnverifiedMarker", {
  message: Schema.String,
  volumeUUID: Schema.String,
}) {}

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Boolean));

export const invoke = Effect.fn("BuildVolume.invoke")(function* (
  spec: VolumeSpec,
  identity: VolumeIdentity,
  request: Request,
) {
  const binary = yield* verifiedHelper;
  const { operation, argument } = request;
  const command = [binary, operation, spec.mountPoint, identity.volumeUUID, argument] as const;
  yield* assertMounted(spec, identity);
  if (operation === "inspect") {
    return yield* capture(["/usr/bin/sudo", "-n", ...command]).pipe(
      Effect.catchTag("CommandFailedError", (failure) =>
        Effect.fail(
          failure.exitCode === 1
            ? new UnverifiedMarker({
                volumeUUID: identity.volumeUUID,
                message:
                  "Restricted .fseventsd/no_log inspection failed. Check the directory and cached sudo credentials.",
              })
            : failure,
        ),
      ),
      Effect.flatMap(decode),
    );
  }
  const output = yield* capture(
    operation === "hide" ||
      operation === "metadata" ||
      (operation === "events" && argument === "absent")
      ? command
      : ["/usr/bin/sudo", ...command],
  );
  if (!(yield* decode(output))) {
    return yield* Effect.fail(
      new ProbeError({ message: `Incomplete marker operation: ${operation}` }),
    );
  }
  return true;
});
