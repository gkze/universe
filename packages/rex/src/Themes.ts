/**
 * Select Rex's light and dark themes, importing them first if Rex doesn't have
 * them yet. Talks to the Rex server's control API through rex-sdk, and uses
 * only Rex.app's own actions, so Remote Control must be on. Safe to repeat: a
 * theme Rex can already select is never re-imported. Without a running Rex
 * server it says so and leaves the themes for the next bootstrap.
 *
 * Usage: universe rex themes <dir>, where <dir> holds Ghostty palette files
 * named after the themes. Rex names an imported theme after its file.
 */
import { Argument, Command } from "effect/cli";
import { Array, Config, Console, Effect, Option, Path, Schema } from "effect";
import { RexSdk, rexSdkLayerFromOptions } from "rex-sdk";
import { ChildProcess } from "effect/process";
import type { ClientId } from "rex-sdk";
import { Run } from "effected/commands/Run";

const themes = [
  { name: "Catppuccin Latte", appearance: "light" },
  { name: "Catppuccin Frappé", appearance: "dark" },
] as const;

/** One theme to select in Rex for a given appearance. */
export type Theme = (typeof themes)[number];

const later = "themes apply on the next bootstrap";

/**
 * Select `theme` on `clientId`, importing it from `dir` first if Rex rejects
 * the palette name with `invalid_value`.
 */
export const selectTheme = Effect.fn("selectTheme")(function* (
  clientId: ClientId,
  dir: string,
  theme: Theme,
) {
  const rex = yield* RexSdk;
  const path = yield* Path.Path;
  const perform = (action: string, args: Record<string, string>) =>
    rex.clients.perform({ clientId, action, args });
  const select = perform(`client.setting.themes.${theme.appearance}.palette`, {
    value: theme.name,
  });
  yield* select.pipe(
    // Rex doesn't have the theme yet. Importing also selects it; selecting
    // again confirms the import produced a theme by that name.
    Effect.catchIf(
      (error) => error._tag === "RexServerError" && error.code === "invalid_value",
      () =>
        perform("client.theme.import", { path: path.join(dir, theme.name) }).pipe(
          Effect.andThen(select),
          Effect.andThen(Console.log(`rex-themes: imported ${theme.name}`)),
        ),
    ),
  );
});

/** Select both Catppuccin themes on every connected Rex.app client. */
export const applyAll = Effect.fn("applyAll")(function* (dir: string) {
  const rex = yield* RexSdk;
  const { clients } = yield* rex.clients.list({ kinds: ["app"] });
  // A missing connection state means connected; "lost" may still reconnect.
  const apps = clients.filter((client) => !Option.contains(client.connectionState, "lost"));
  yield* Array.match(apps, {
    onEmpty: () => Console.log(`rex-themes: Rex.app isn't running; ${later}`),
    onNonEmpty: () =>
      Effect.forEach(
        Array.cartesian(apps, themes),
        ([app, theme]) => selectTheme(app.clientId, dir, theme),
        { discard: true },
      ),
  });
});

/**
 * Apply themes across connected Rex clients, tolerating a missing Rex server.
 */
export const run = Effect.fn("run")(function* (dir: string) {
  yield* applyAll(dir).pipe(
    Effect.catchTag("RexConnectionError", (error) =>
      Console.log(`rex-themes: no Rex server (${error.message}); ${later}`),
    ),
    Effect.catchTag("RexUnsupportedApiRevision", (error) =>
      Console.warn(`rex-themes: ${error.message} Keeping the current themes.`),
    ),
  );
});

const decodeStatus = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ endpoint: Schema.NonEmptyString })),
);

/** Preserve explicit URLs. Ask the bundled CLI where its server lives otherwise. */
export const discover = Effect.fn("discover")(function* (server: Option.Option<string>) {
  if (Option.isSome(server)) {
    return server;
  }
  return yield* Run.text(
    ChildProcess.make("rex", ["--autostart=false", "server", "status", "--json"], {
      extendEnv: true,
      stdin: "ignore",
    }),
    { trim: false },
  ).pipe(
    Effect.flatMap(decodeStatus),
    Effect.map(({ endpoint }) => Option.some(endpoint)),
    Effect.catchTag("CommandFailedError", (error) =>
      error.stderr?.split("\n")[0] === "Error: rex server is not running"
        ? Effect.succeed(Option.none<string>())
        : Effect.fail(error),
    ),
  );
});

const bootstrap = Effect.fn("bootstrap")(function* (dir: string) {
  const server = yield* discover(yield* Config.option(Config.NonEmptyString("REX_SERVER")));
  if (Option.isNone(server)) {
    return yield* Console.log(`rex-themes: no Rex server; ${later}`);
  }
  return yield* run(dir).pipe(Effect.provide(rexSdkLayerFromOptions({ server: server.value })));
});

export const command = Command.make(
  "themes",
  {
    dir: Argument.Directory("dir").pipe(
      Argument.withDescription("Directory holding Ghostty palette files named after the themes"),
    ),
  },
  ({ dir }) => bootstrap(dir),
).pipe(Command.withDescription("Select Rex's light and dark themes, importing them if needed"));
