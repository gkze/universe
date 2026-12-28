import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, FileSystem } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { describe, expect } from "bun:test";
import { archiveWithHttp } from "#RuntimeArchive";
import { v8 } from "#V8";

const fixture = (status: number, variables: Readonly<Record<string, string>> = {}) => {
  const requests: string[] = [];
  const http = HttpClient.make((request, url) => {
    requests.push(url.href);
    const response = new Response("incorrect archive", { status });
    return Effect.succeed(HttpClientResponse.fromWeb(request, response));
  });
  const settings = ConfigProvider.layer(ConfigProvider.fromEnvRecord(variables));
  const run = (root: string, host: string) =>
    archiveWithHttp(root, host).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provide(settings),
    );
  return { requests, run };
};

describe("host V8 archive", () => {
  Testing.effect("incompatible hosts and mismatched overrides never download a substitute", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* Testing.temporaryDirectory;
      const { requests, run } = fixture(200, { RUSTY_V8_ARCHIVE: "provided.a.gz" });
      expect((yield* Effect.flip(run(root, "other")))._tag).toBe("RuntimeInputError");
      yield* fs.writeFileString(`${root}/provided.a.gz`, "incorrect bytes");
      expect((yield* Effect.flip(run(root, v8.target)))._tag).toBe("RuntimeInputError");
      expect(requests).toEqual([]);
      expect(yield* fs.exists(`${root}/.build`)).toBe(false);
    }),
  );

  Testing.effect("download and checksum failures never publish a cache entry", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* Testing.temporaryDirectory;
      for (const status of [404, 200]) {
        const { requests, run } = fixture(status);
        const failure = yield* Effect.flip(run(root, v8.target));
        expect(failure._tag).toBe(status === 200 ? "RuntimeInputError" : "HttpClientError");
        expect(requests).toEqual([v8.url]);
        expect(yield* fs.readDirectory(`${root}/.build/v8`)).toEqual([]);
      }
    }),
  );
});
