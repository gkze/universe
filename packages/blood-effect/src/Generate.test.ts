import * as Testing from "effected/bun/testing";
import { ConfigProvider, Effect, FileSystem } from "effect";
import { describe, expect, setDefaultTimeout } from "bun:test";
import { generate } from "#Generate";

// The first invocation can compile the locked Rust emitter from a cold cache.
const coldEmitterTimeoutMs = 120_000;
setDefaultTimeout(coldEmitterTimeoutMs);

const runtime = `#include <stdint.h>
#include <stddef.h>
extern int32_t blood_thread_enter(void);
extern void blood_thread_leave(void);
extern int32_t blood_last_trap_code(void);
`;
const fixture = Effect.fn(function* (exports: string) {
  const directory = yield* Testing.temporaryDirectory;
  const header = `${directory}/sample.h`;
  const output = `${directory}/Sample.ts`;
  const library = `${directory}/sample.dylib`;
  yield* Testing.writeFile(header, runtime + exports);
  return { header, library, output };
});

describe("Blood service generation", () => {
  Testing.effect("an invalid selected Swift root cannot fall back or publish a service", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const service = yield* fixture("extern uint32_t answer(void);");
      for (const root of ["", "relative", yield* Testing.temporaryDirectory]) {
        // The default environment treats empty variables as absent. Also
        // exercise a provider which preserves an explicit empty selection.
        const config = ConfigProvider.fromUnknown(
          { BLOOD_EFFECT_SWIFT_ROOT: root },
          { preserveEmptyStrings: true },
        );
        const attempt = generate({ modules: [service], check: false }).pipe(
          Effect.provide(ConfigProvider.layerAdd(config, { asPrimary: true })),
        );
        const failure = yield* Effect.flip(attempt);
        if (!root.startsWith("/")) {
          expect(failure.message).toContain("absolute Swift toolchain root");
        }
        expect(yield* fs.exists(service.output)).toBe(false);
      }
    }),
  );

  Testing.effect("rejects a service name shadowing a runtime global or generated type", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const options = yield* fixture(
        "extern void fill(uint8_t *bytes_ptr, size_t bytes_len);\nextern uint32_t answer(void);",
      );
      for (const name of ["URL", "ReturnType", "Uint8Array", "Uint32Array"]) {
        const output = options.output.replace("Sample.ts", `${name}.ts`);
        const failure = yield* Effect.flip(
          generate({ modules: [{ ...options, output }], check: false }),
        );
        expect(failure._tag).toBe("InvalidExport");
        expect(yield* fs.exists(output)).toBe(false);
      }
    }),
  );

  Testing.effect("rejects unsupported signatures before creating a module", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const options = yield* fixture("");
      yield* Effect.forEach(
        [
          "extern int32_t bad(uint8_t *data_ptr, uint32_t data_len);",
          "extern int32_t bad(int64_t *data_ptr, size_t other_len);",
          "extern void bad(int32_t count, ...);",
          "extern void bad(void (*callback)(int32_t));",
          "extern uint8_t *bad(void);",
        ],
        (declaration) =>
          Effect.gen(function* () {
            yield* fs.writeFileString(options.header, runtime + declaration);
            const error = yield* Effect.flip(generate({ modules: [options], check: false }));
            expect(error._tag).toBe("InvalidExport");
          }),
      );
      expect(yield* fs.exists(options.output)).toBe(false);
    }),
  );
});

Testing.effect("a repository lint violation blocks the whole batch before publication", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const service = yield* fixture("extern uint32_t answer(void);");
    const previous = "export const previous = true;\n";
    yield* fs.writeFileString(service.output, previous);
    const output = service.output.replace("Sample.ts", "bad_filename.ts");
    const declarations = JSON.stringify([
      {
        name: "Sample",
        path: "fixtures.Sample",
        fields: [{ name: "ok", ty: "Bool", depth: 0 }],
        variants: [],
      },
    ]);
    const modules = [service, { output, declarations }] as const;
    for (const check of [false, true]) {
      const error = yield* Effect.flip(generate({ modules, check }));
      expect(error.message).toContain("unicorn(filename-case)");
      expect(yield* fs.readFileString(service.output)).toBe(previous);
      expect(yield* fs.exists(output)).toBe(false);
    }
  }),
);

Testing.effect("rejects two names for one physical output before emitting", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const directory = yield* Testing.temporaryDirectory;
    yield* fs.symlink(directory, `${directory}/alias`);
    const output = `${directory}/Answer.ts`;
    const failure = yield* Effect.flip(
      generate({
        check: false,
        modules: [
          { declarations: "[]", output },
          { declarations: "[]", output: `${directory}/alias/Answer.ts` },
        ],
      }),
    );
    expect(failure).toMatchObject({ message: "Duplicate Blood output" });
    expect(yield* fs.exists(output)).toBe(false);
  }),
);
