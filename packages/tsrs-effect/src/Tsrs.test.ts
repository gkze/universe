/**
 * Unit tests for `@universe/tsrs-effect` diagnostic normalization, normalized
 * file matching, plain CLI JSON encoding, and lazy native loading.
 */
import { describe, expect, test } from "bun:test";
import { diagnosticsForFile, normalizeDiagnostic } from "#index";
import { Option } from "effect";
import { toDiagnosticDTO } from "#Cli";

const tsTypeMismatchCode = 2322;
const tsConfigErrorCode = 5023;
const startOffset = 10;
const tokenLength = 4;
const unavailableNative = "/nonexistent/tsrs-effect.node";

describe("tsrs-effect pure helpers", () => {
  test("normalizes raw diagnostics into Option-wrapped fields", () => {
    const normalized = normalizeDiagnostic({
      code: tsTypeMismatchCode,
      category: "error",
      message: "Type 'number' is not assignable to type 'string'.",
      file: "/repo/src/Example.ts",
      start: startOffset,
      length: tokenLength,
    });

    expect(normalized.code).toBe(tsTypeMismatchCode);
    expect(normalized.category).toBe("error");
    expect(Option.getOrUndefined(normalized.file)).toBe("/repo/src/Example.ts");
    expect(Option.getOrUndefined(normalized.start)).toBe(startOffset);
    expect(Option.getOrUndefined(normalized.length)).toBe(tokenLength);

    const globalDiag = normalizeDiagnostic({
      code: tsConfigErrorCode,
      category: "warning",
      message: "Global warning",
    });
    expect(globalDiag.category).toBe("warning");
    expect(Option.isNone(globalDiag.file)).toBe(true);
  });

  test("filters diagnostics by normalized target path and optional global errors", () => {
    const diagnostics = [
      normalizeDiagnostic({
        code: tsTypeMismatchCode,
        category: "error",
        message: "target error",
        file: "/repo/packages/foo/src/Target.ts",
        start: 0,
        length: 1,
      }),
      normalizeDiagnostic({
        code: tsTypeMismatchCode,
        category: "error",
        message: "other file error",
        file: "/repo/packages/foo/src/Other.ts",
        start: 0,
        length: 1,
      }),
      normalizeDiagnostic({
        code: tsConfigErrorCode,
        category: "error",
        message: "global error",
      }),
    ];

    const relative = diagnosticsForFile(diagnostics, "./packages/foo/src/Target.ts", {
      cwd: "/repo",
    });
    expect(relative).toHaveLength(1);
    expect(relative[0]?.message).toBe("target error");

    const normalized = diagnosticsForFile(diagnostics, "/repo/./packages/foo/src/../src/Target.ts");
    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.message).toBe("target error");

    const suffix = diagnosticsForFile(diagnostics, "packages/foo/src/Target.ts");
    expect(suffix).toHaveLength(1);

    const withGlobal = diagnosticsForFile(diagnostics, "packages/foo/src/Target.ts", {
      includeGlobal: true,
    });
    expect(withGlobal).toHaveLength(2);
  });

  test("encodes diagnostics as plain JSON without Effect Option internals", () => {
    const dto = toDiagnosticDTO(
      normalizeDiagnostic({
        code: tsTypeMismatchCode,
        category: "error",
        message: "target error",
        file: "/repo/packages/foo/src/Target.ts",
        start: startOffset,
        length: tokenLength,
      }),
    );
    const encoded = JSON.stringify(dto);

    expect(dto.file).toBe("/repo/packages/foo/src/Target.ts");
    expect(dto.start).toBe(startOffset);
    expect(dto.length).toBe(tokenLength);
    expect(encoded).not.toContain("_tag");
    expect(encoded).not.toContain("_id");

    const globalDTO = toDiagnosticDTO(
      normalizeDiagnostic({
        code: tsConfigErrorCode,
        category: "warning",
        message: "Global warning",
      }),
    );
    expect(globalDTO.file).toBeNull();
    expect(globalDTO.start).toBeNull();
    expect(globalDTO.length).toBeNull();
  });

  test("imports the package and CLI without loading the native addon", () => {
    // oxlint-disable-next-line node/no-sync -- Synchronous subprocess isolates native loading in a fresh Bun process.
    const result = Bun.spawnSync({
      cmd: [
        process.execPath,
        "-e",
        'await import("@universe/tsrs-effect"); await import("@universe/tsrs-effect/Cli");',
      ],
      cwd: `${import.meta.dir}/../../schema-codegen`,
      // oxlint-disable-next-line node/no-process-env -- Preserve the test runner environment while hiding the addon.
      env: { ...process.env, NAPI_RS_NATIVE_LIBRARY_PATH: unavailableNative },
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr.toString()).toBe("");
  });
});
