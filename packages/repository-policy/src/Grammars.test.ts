import * as Testing from "effected/bun/testing";
import { project, projections } from "#Grammars";
import { Effect } from "effect";
import { expect } from "bun:test";

const source = (rev: string) =>
  JSON.stringify({
    devDependencies: { "tree-sitter-blood": `github:example/grammar#${rev}` },
  });

Testing.effect(
  "one immutable grammar revision drives both editors, preserving unrelated sections",
  () =>
    Effect.gen(function* () {
      const revision = "a".repeat(40);
      const items = yield* projections(source(revision));
      expect(items).toHaveLength(2);
      for (const item of items) {
        const text = `# leading\n${item.section}\nrev = "stale"\n# End generated grammar.\n\n[next]\nvalue = 42\n`;
        const expected = yield* project(text, item);
        expect(expected).toContain(revision);
        expect(expected).toContain("example/grammar");
        expect(expected).toEndWith("\n\n[next]\nvalue = 42\n");
        expect(yield* project(expected, item)).toBe(expected);
        expect((yield* Effect.flip(project(text + text, item)))._tag).toBe("GrammarError");
        const unbounded = text.replace("# End generated grammar.", "");
        expect((yield* Effect.flip(project(unbounded, item)))._tag).toBe("GrammarError");
      }
      const floating = projections(source("main"));
      expect((yield* Effect.flip(floating))._tag).toBe("SchemaError");
    }),
);
