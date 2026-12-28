import * as Testing from "effected/bun/testing";
import { Effect, FileSystem } from "effect";
import { describe, expect } from "bun:test";
import { generate } from "#Generate";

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
  return { header, library, output, check: false };
});

describe("Blood service generation", () => {
  Testing.effect(
    "derives named inputs, slice lengths, return types and the layer from a header",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const options = yield* fixture(`extern void reset(void);
extern uint64_t sample(const double *values_ptr, size_t values_len, int64_t offset);`);
        yield* generate(options);
        const code = yield* fs.readFileString(options.output);
        expect(code).toContain('new URL("sample.dylib", import.meta.url)');
        expect(code).toContain('sample: { args: ["ptr", "u64", "i64"], returns: "u64" }');
        expect(code).toContain("readonly values: Float64Array");
        expect(code).toContain("readonly offset: bigint");
        expect(code).toContain("symbols.sample(...slice(args.values), args.offset)");
        expect(code).toContain("symbols.reset()");
        expect(code).toContain("export const SampleLive = Layer.effect(Sample, make)");
        expect(code).not.toContain("bind_blood_thread_enter");
        yield* generate({ ...options, check: true });
        yield* fs.writeFileString(options.header, `${runtime}extern int32_t sample(void);`);
        const error = yield* Effect.flip(generate({ ...options, check: true }));
        expect(error.message).toContain("Stale Blood service");
        expect(yield* fs.readFileString(options.output)).toBe(code);
      }),
  );

  Testing.effect("prints scalar and zero-argument methods without importing slice support", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const options = yield* fixture(`extern uint32_t count(void);
extern double scale(int32_t value, double factor);`);
      const library = options.library.replace("sample.dylib", "sample #1%.dylib");
      yield* generate({ ...options, library });
      const code = yield* fs.readFileString(options.output);
      expect(code).toContain('new URL("sample%20%231%25.dylib", import.meta.url)');
      expect(code).toContain('import { library } from "@universe/blood-effect/Runtime"');
      expect(code).toContain("symbols.count()");
      expect(code).toContain("readonly value: number");
      expect(code).toContain("readonly factor: number");
      expect(code).toContain("symbols.scale(args.value, args.factor)");
      expect(code).not.toContain("tsrs/");
    }),
  );

  Testing.effect("rejects a service name shadowing a runtime global or generated type", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const options = yield* fixture("extern void fill(uint8_t *bytes_ptr, size_t bytes_len);");
      for (const name of ["URL", "ReturnType", "Uint8Array"]) {
        const output = options.output.replace("Sample.ts", `${name}.ts`);
        const failure = yield* Effect.flip(generate({ ...options, output }));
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
            const error = yield* Effect.flip(generate(options));
            expect(error._tag).toBe("InvalidExport");
          }),
      );
      expect(yield* fs.exists(options.output)).toBe(false);
    }),
  );
});
