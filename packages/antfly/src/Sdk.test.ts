import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { inspect, mountModes } from "#SdkModes";
import { digest } from "@universe/openapi-blood/Native";
import { expect } from "bun:test";
import { pinnedSpec } from "#SdkInputs";

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Testing.temporaryDirectory;
  const spec = `${root}/contract.yaml`;
  const test = `${root}/packages/antfly/src/generated_tests.blood`;
  const body = "openapi: 3.0.3\n";
  const url = "https://raw.githubusercontent.com/antflydb/antfly/v0.0.0/openapi.yaml";
  const sha = digest(body).slice("sha256:".length);
  yield* fs.makeDirectory(`${root}/packages/antfly/src`, { recursive: true });
  yield* fs.writeFileString(spec, body);
  yield* fs.writeFileString(test, `// ${url}\npriv const SPEC_SHA256: str = "${sha}"\n`);
  return { fs, root, spec, body, url, test };
});

Testing.effect("a pinned contract binds the exact local bytes to the existing native test", () =>
  Effect.gen(function* () {
    const { fs, root, spec, body, url } = yield* fixture;
    const frozen = yield* pinnedSpec(root, spec);
    yield* fs.writeFileString(spec, `${body}\n`);
    expect(frozen.url).toBe(url);
    expect(frozen.version).toBe("0.0.0");
    expect(digest(frozen.bytes)).toBe(digest(body));
    expect((yield* Effect.flip(pinnedSpec(root, spec)))._tag).toBe("SdkError");
  }),
);

Testing.effect("a missing contract declaration blocks generation", () =>
  Effect.gen(function* () {
    const { fs, root, spec, test } = yield* fixture;
    yield* fs.writeFileString(test, "// missing pin\n");
    expect(yield* Effect.isFailure(pinnedSpec(root, spec))).toBe(true);
  }),
);

Testing.effect("SDK permissions preserve immutable mounts and never follow a link", () =>
  Effect.gen(function* () {
    const { fs, root, spec } = yield* fixture;
    const mount = `${root}/.blood/pkgs/pin`;
    yield* fs.makeDirectory(mount, { recursive: true });
    const input = `${mount}/lib.blood`;
    yield* fs.writeFileString(input, "namespace fixture");
    yield* mountModes(root, true);
    const files = yield* inspect(root);
    expect(files.find(({ path }) => path.endsWith("lib.blood"))?.mode).toBe("0444");
    yield* fs.symlink(spec, `${root}/unsafe`);
    expect(yield* Effect.isFailure(mountModes(root, false))).toBe(true);
    expect(yield* fs.readFileString(input)).toBe("namespace fixture");
  }),
);
