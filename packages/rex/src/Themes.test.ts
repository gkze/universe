import * as Testing from "effected/bun/testing";
import {
  ClientId,
  RexConnectionError,
  RexControl,
  RexServerError,
  RexUnsupportedApiRevision,
  rexAttachmentsLayerWithoutDependencies,
  rexConfigLayerFromOptions,
  rexNamespaceServicesLayerWithoutDependencies,
  rexSdkLayerWithoutDependencies,
} from "rex-sdk";
import { Effect, Layer, Option, Queue, Ref, Result, Schema } from "effect";
import type { IRexControl, RexControlEvent, RexEventsLost, RexRequestError } from "rex-sdk";
import { applyAll, run, selectTheme } from "#Themes";
import { describe, expect } from "bun:test";
import type { Cause } from "effect";

type RequestCall = {
  readonly method: string;
  readonly payload: Schema.Json | undefined;
};

const isImportAction = Schema.is(Schema.Struct({ action: Schema.Literal("client.theme.import") }));

const wireClient = (clientId: string, connectionState?: string) => ({
  client_id: clientId,
  principal: { kind: "peer", transport: "unix", display: "uid 501" },
  connected_at: "2026-01-01T00:00:00Z",
  ...(connectionState === undefined ? {} : { connection_state: connectionState }),
});

const serverError = (code: string) =>
  new RexServerError({
    method: "client.perform",
    requestId: "req-1",
    status: 400,
    serverMessage: `error: ${code}`,
    code,
  });

const fakeSdk = (
  handler: (
    method: string,
    payload: Schema.Json | undefined,
  ) => Effect.Effect<Schema.Json, RexRequestError>,
) => {
  const control: IRexControl = {
    request: (method, payload) =>
      handler(method, payload).pipe(Effect.map((response) => ({ seq: 1, payload: response }))),
    connection: Effect.succeed({
      generation: 1,
      clientId: Option.none(),
      resumed: false,
      maxMessageBytes: 1_048_576,
      apiRevision: 1,
      features: [],
    }),
    subscribe: Queue.bounded<RexControlEvent, RexEventsLost | Cause.Done>(1),
  };
  const base = Layer.merge(
    Layer.succeed(RexControl, control),
    rexConfigLayerFromOptions({ server: "unix:///tmp/rex.sock" }).pipe(Layer.orDie),
  );
  const shared = rexAttachmentsLayerWithoutDependencies.pipe(Layer.provideMerge(base));
  const namespaces = rexNamespaceServicesLayerWithoutDependencies.pipe(Layer.provideMerge(shared));
  return rexSdkLayerWithoutDependencies.pipe(Layer.provide(namespaces));
};

describe("selectTheme", () => {
  Testing.effect("selects an already-present theme without importing", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RequestCall[]>([]);
      const sdk = fakeSdk((method, payload) =>
        Ref.update(calls, (prev) => [...prev, { method, payload }]).pipe(
          Effect.as({ performed_by: "client:app-1" }),
        ),
      );

      yield* selectTheme(ClientId.make("client:app-1"), "/themes", {
        name: "Catppuccin Latte",
        appearance: "light",
      }).pipe(Effect.provide(sdk));

      expect(yield* Ref.get(calls)).toEqual([
        {
          method: "client.perform",
          payload: {
            client_id: "client:app-1",
            action: "client.setting.themes.light.palette",
            args: { value: "Catppuccin Latte" },
          },
        },
      ]);
    }),
  );

  Testing.effect("imports and re-selects when Rex returns invalid_value", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RequestCall[]>([]);
      const imported = yield* Ref.make(false);
      const sdk = fakeSdk((method, payload) =>
        Effect.gen(function* () {
          yield* Ref.update(calls, (prev) => [...prev, { method, payload }]);
          if (isImportAction(payload)) {
            yield* Ref.set(imported, true);
            return { performed_by: "client:app-1" };
          }
          return (yield* Ref.get(imported))
            ? { performed_by: "client:app-1" }
            : yield* Effect.fail(serverError("invalid_value"));
        }),
      );

      yield* selectTheme(ClientId.make("client:app-1"), "/themes/", {
        name: "Catppuccin Frappé",
        appearance: "dark",
      }).pipe(Effect.provide(sdk));

      expect(yield* Ref.get(calls)).toEqual([
        {
          method: "client.perform",
          payload: {
            client_id: "client:app-1",
            action: "client.setting.themes.dark.palette",
            args: { value: "Catppuccin Frappé" },
          },
        },
        {
          method: "client.perform",
          payload: {
            client_id: "client:app-1",
            action: "client.theme.import",
            args: { path: "/themes/Catppuccin Frappé" },
          },
        },
        {
          method: "client.perform",
          payload: {
            client_id: "client:app-1",
            action: "client.setting.themes.dark.palette",
            args: { value: "Catppuccin Frappé" },
          },
        },
      ]);
    }),
  );

  Testing.effect("propagates non-invalid_value server errors", () =>
    Effect.gen(function* () {
      const sdk = fakeSdk(() => Effect.fail(serverError("permission_denied")));

      const outcome = yield* Effect.result(
        selectTheme(ClientId.make("client:app-1"), "/themes", {
          name: "Catppuccin Latte",
          appearance: "light",
        }).pipe(Effect.provide(sdk)),
      );

      expect(Result.isFailure(outcome)).toBe(true);
      if (Result.isFailure(outcome)) {
        expect(outcome.failure._tag).toBe("RexServerError");
        if (outcome.failure._tag === "RexServerError") {
          expect(outcome.failure.code).toBe("permission_denied");
        }
      }
    }),
  );
});

describe("applyAll", () => {
  Testing.effect("applies themes to connected clients and skips lost clients", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RequestCall[]>([]);
      const sdk = fakeSdk((method, payload) => {
        if (method === "client.list") {
          return Effect.succeed({
            clients: [
              wireClient("client:connected-1", "connected"),
              wireClient("client:implicit-2"),
              wireClient("client:lost-3", "lost"),
            ],
          });
        }
        return Ref.update(calls, (prev) => [...prev, { method, payload }]).pipe(
          Effect.as({ performed_by: "client:connected-1" }),
        );
      });

      yield* applyAll("/themes").pipe(Effect.provide(sdk));

      expect(yield* Ref.get(calls)).toEqual([
        {
          method: "client.perform",
          payload: {
            client_id: "client:connected-1",
            action: "client.setting.themes.light.palette",
            args: { value: "Catppuccin Latte" },
          },
        },
        {
          method: "client.perform",
          payload: {
            client_id: "client:connected-1",
            action: "client.setting.themes.dark.palette",
            args: { value: "Catppuccin Frappé" },
          },
        },
        {
          method: "client.perform",
          payload: {
            client_id: "client:implicit-2",
            action: "client.setting.themes.light.palette",
            args: { value: "Catppuccin Latte" },
          },
        },
        {
          method: "client.perform",
          payload: {
            client_id: "client:implicit-2",
            action: "client.setting.themes.dark.palette",
            args: { value: "Catppuccin Frappé" },
          },
        },
      ]);
    }),
  );

  Testing.effect("succeeds without calling perform when no connected clients exist", () =>
    Effect.gen(function* () {
      const calls = yield* Ref.make<readonly RequestCall[]>([]);
      const sdk = fakeSdk((method, payload) => {
        if (method === "client.list") {
          return Effect.succeed({ clients: [wireClient("client:lost-1", "lost")] });
        }
        return Ref.update(calls, (prev) => [...prev, { method, payload }]).pipe(
          Effect.as({ performed_by: "client:lost-1" }),
        );
      });

      yield* applyAll("/themes").pipe(Effect.provide(sdk));

      expect(yield* Ref.get(calls)).toEqual([]);
    }),
  );
});

describe("run", () => {
  Testing.effect(
    "keeps existing themes when the running server cannot negotiate the SDK revision",
    () =>
      Effect.gen(function* () {
        const sdk = fakeSdk(() =>
          Effect.fail(
            new RexUnsupportedApiRevision({
              endpoint: "unix:///tmp/rex.sock",
              requiredRevision: 41,
              serverRevision: 31,
            }),
          ),
        );

        yield* run("/themes").pipe(Effect.provide(sdk));
      }),
  );

  Testing.effect("catches RexConnectionError cleanly when no Rex server is running", () =>
    Effect.gen(function* () {
      const sdk = fakeSdk(() =>
        Effect.fail(new RexConnectionError("unix:///tmp/rex.sock", "connect", "ENOENT")),
      );

      yield* run("/themes").pipe(Effect.provide(sdk));
    }),
  );
});
