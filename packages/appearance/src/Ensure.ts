/**
 * Initialize the active flavor link and XDG bridges when a device has not
 * selected an appearance yet.
 */
import { Argument, Command } from "effect/cli";
import { Config, Effect, FileSystem, Option, Path } from "effect";
import { pointAt } from "#Flavor";
import { syncXDGBridges } from "#Bridges";

const configValue = (key: string) =>
  Config.String(key).pipe(
    Config.withDefault(""),
    Config.map((value) => (value.trim() === "" ? undefined : value)),
  );

/**
 * Point `<dir>/current` at a default flavor and refresh the XDG bridges when
 * no appearance link exists yet. Existing selections are preserved.
 */
export const ensureAppearance = Effect.fn("ensureAppearance")(function* (
  dir: string,
  configHome: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entry = yield* fs.lstat(path.join(dir, "current")).pipe(
    Effect.map(Option.some),
    Effect.catchReason("PlatformError", "NotFound", () =>
      Effect.succeed(Option.none<FileSystem.File.Info>()),
    ),
  );
  if (Option.isNone(entry)) {
    const dark = yield* fs.exists(path.join(dir, "dark"));
    const light = yield* fs.exists(path.join(dir, "light"));
    if (dark || light) yield* pointAt(dir, dark ? "dark" : "light");
  }
  yield* syncXDGBridges(dir, configHome);
});

export const command = Command.make(
  "ensure",
  {
    dir: Argument.Directory("dir").pipe(
      Argument.withDescription("The directory holding the light and dark directories"),
    ),
  },
  ({ dir }) =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const home = yield* Config.String("HOME");
      const configHome = (yield* configValue("XDG_CONFIG_HOME")) ?? path.join(home, ".config");
      yield* ensureAppearance(dir, configHome);
    }),
).pipe(Command.withDescription("Initialize the default flavor link and XDG bridges"));
