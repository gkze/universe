/** Behavior regressions; source examples are from ASD-STE100 Issue 9 pp. 87–114. */
import * as Testing from "@universe/effect-bun/Testing";
import { Effect, Path, Stream } from "effect";
import { checkText, limits, sentences, sourceLines, wordCount } from "#ste-check-structure";
import { describe, expect, test } from "bun:test";
import { ChildProcess } from "effect/process";
import type { Mode } from "#ste-check-structure";

const rules = (text: string, mode: Mode = "procedural"): readonly string[] =>
  checkText(text, mode).map(({ rule }) => rule);

const runCli = Effect.fn("runCli")(function* (args: readonly string[], input?: string) {
  const path = yield* Path.Path;
  const script = path.join(import.meta.dir, "ste-check-structure.ts");
  const handle = yield* ChildProcess.make("bun", [script, ...args], {
    extendEnv: true,
    stdin:
      input === undefined ? "ignore" : { stream: Stream.make(new TextEncoder().encode(input)) },
    stderr: "pipe",
  });
  const [stdout, exitCode] = yield* Effect.all(
    [Stream.mkString(Stream.decodeText(handle.stdout)), handle.exitCode],
    { concurrency: "unbounded" },
  );
  return { stdout, exitCode };
}, Effect.scoped);

describe("ste-check-structure", () => {
  test("source word counts match ASD-STE100 Issue 9 examples", () => {
    const examples: readonly (readonly [string, number])[] = [
      ["Install the three auxiliary screws (2) in the flange of the motor assembly (9).", 14],
      [
        "Put preservation oil into the unit through the vent hole until the oil level is approximately 6 mm (0.24 inches) below the surface of the flange cover.",
        25,
      ],
      [
        "Continue until the oil level is approximately 6 mm (0.24 in) below the surface of the flange cover.",
        16,
      ],
      ["Make sure that the EMER pushbutton switch is released (the EMER legend is off).", 10],
      ["Remove the safety pin (10).", 5],
      ["Make sure that the temperature in the room is 10 °C.", 10],
      ["Make sure that the temperature in the room is 10 degrees Celsius.", 10],
      ["The unit weighs 20 kg.", 4],
      ["The unit weighs 20 kilograms.", 4],
      ["The resistance must be 10 Ω.", 5],
      ["The resistance must be 10 ohms.", 5],
      ["The maintenance team does a test of this system each day at 10 a.m.", 13],
      ["Examine the No. 1 bearing installation.", 5],
      ["Tag circuit breaker 36L7.", 4],
      ["Touch the “Service Overview” arrow to select the function page.", 9],
      ["Clean the surface with a soap-and-water solution.", 7],
      ["Use the trial-and-error method.", 4],
      ["Do the applicable test(s).", 4],
      ["Use 180-grit abrasive cloth.", 4],
      ["Examine item 57-21-16.", 3],
      ["Use 1,000 parts.", 3],
      ["Measure 0.5 cc/minute.", 2],
    ];
    for (const [text, expected] of examples) {
      expect(wordCount(text)).toBe(expected);
    }
  });

  test("soft wrap does not change length or paragraph count", () => {
    const text =
      "Put preservation oil into the unit through the vent hole until the oil level is approximately 6 mm (0.24 inches) below the surface of the flange cover.";
    const wrapped = text
      .replace(" through", "\nthrough")
      .replace(" approximately", "\napproximately");
    expect(rules(text)).toEqual(rules(wrapped));
    expect(rules(wrapped)).toContain("5.1");
    expect(rules(text.split(" ").join("\n"), "descriptive")).not.toContain("6.6");
    expect(
      rules(Array.from({ length: 7 }, () => "The valve opens.").join(" "), "descriptive"),
    ).toContain("6.6");
  });

  test("visible link and code words are counted", () => {
    for (const text of [
      "Read [the full installation procedure](https://example.test/path).",
      "Read `the full installation procedure`.",
    ]) {
      expect(wordCount(text)).toBe(5);
    }
    expect(rules(`Read \`${"word ".repeat(21)}\`.`)).toContain("5.1");
    expect(rules("[Don't open it](https://example.test).")).toContain("4.2");
    expect(rules("Read [the label](https://example.test/should;etc.).")).toEqual([]);
  });

  test("immutable quotes and code are excluded from grammar checks", () => {
    const content = "don't; it has opened and is running when it could move, e.g. now";
    const blocked = new Set(["4.2", "8.1", "3.4", "3.5", "5.4", "1.2/1.3/1.4", "GR-6"]);
    for (const [opening, closing] of [
      ['"', '"'],
      ["“", "”"],
      ["'", "'"],
      ["‘", "’"],
      ["`", "`"],
    ] as const) {
      const found = rules(`Read ${opening}${content}${closing}.`);
      expect(found.some((rule) => blocked.has(rule))).toBe(false);
    }
    expect(wordCount(`Read "${content}".`)).toBe(2);
    expect(rules("Don't open it.")).toContain("4.2");
  });

  test("parentheses keep grammar checks and verify inner length", () => {
    const text = "Read (don't open it; it is running when it could move).";
    const found = new Set(rules(text));
    for (const expected of ["4.2", "8.1", "3.5", "1.2/1.3/1.4"]) {
      expect(found.has(expected)).toBe(true);
    }
    const nested = `Read (the label (${"word ".repeat(21)})).`;
    expect(wordCount(nested)).toBe(2);
    const lengths = checkText(nested, "procedural").filter(({ rule }) => rule === "5.1");
    expect(lengths).toHaveLength(1);
    expect(lengths[0]?.message).toContain("Parenthetical");
  });

  test("rule 8.4 list units and rule 6.6 fragments", () => {
    const lead =
      "To extinguish a possible fire, portable fire extinguishers are installed\nin these areas:";
    const items =
      "\n- The cockpit\n- The cabin\n- The cabin sub-compartment\n- The crew rest compartment.";
    expect(sentences(sourceLines(lead + items)).map(([, sentence]) => wordCount(sentence))).toEqual(
      [13, 2, 2, 3, 4],
    );
    for (const marker of ["-", "1.", "A.", "(1)"]) {
      const text = `${lead}\n${Array.from({ length: 7 }, () => `${marker} A part`).join("\n")}`;
      const findings = checkText(text, "descriptive").filter(({ rule }) => rule === "6.6");
      expect(findings).toHaveLength(1);
      expect(findings[0]?.message).toContain("Manual review");
    }
    expect(rules(`Check these:\n- ${"word ".repeat(12)}\n  ${"word ".repeat(10)}`)).toContain(
      "5.1",
    );
    expect(rules(`${"word ".repeat(21)}:\n- Short item`)).toContain("5.1");
    expect(rules(`${"word ".repeat(10)}: ${"word ".repeat(12)}`)).toContain("5.1");
  });

  test("modals are vocabulary candidates, not blanket violations", () => {
    for (const text of [
      "Previously, the unit could operate.",
      "The unit could fail.",
      "The unit should operate.",
    ]) {
      const findings = checkText(text, "descriptive");
      expect(findings.map(({ rule }) => rule)).not.toContain("3.2");
      const modal = findings.find(({ rule }) => rule === "1.2/1.3/1.4");
      expect(modal?.message).toContain("permitted as past CAN");
    }
    const latin = checkText("Use tools, e.g. pliers.", "procedural").find(
      ({ rule }) => rule === "GR-6",
    );
    expect(latin?.message).toContain("Recommendation");
  });

  test("locations, boundaries, notes, and modes", () => {
    const text = "# Heading\n\nThe valve opens.\nDon't close it.";
    const contraction = checkText(text, "procedural").find(({ rule }) => rule === "4.2");
    expect(contraction?.line).toBe(4);
    expect(sentences(sourceLines("Read it.\n```\nDon't do it;\n```\nClose it."))).toEqual([
      [1, "Read it."],
      [5, "Close it."],
    ]);
    expect(rules(`NOTE: ${"word ".repeat(21)}.`)).not.toContain("5.1");
    expect(rules(`${"word ".repeat(21)}.`)).toContain("5.1");
    expect(rules(`${"word ".repeat(25)}.`, "descriptive")).not.toContain("6.3");
    expect(rules(`${"word ".repeat(26)}.`, "descriptive")).toContain("6.3");
  });

  test("safety and note limits apply to every sentence", () => {
    for (const label of ["WARNING", "CAUTION"]) {
      const findings = checkText(
        `${label}: ${"word ".repeat(20)}. ${"word ".repeat(21)}.`,
        "descriptive",
      );
      const lengths = findings.filter(({ rule }) => rule === "5.1" || rule === "6.3");
      expect(lengths).toHaveLength(1);
      expect(lengths[0]?.rule).toBe("5.1");
      expect(lengths[0]?.message).toContain("21 words");
    }
    const noteFindings = checkText(
      `NOTE: ${"word ".repeat(25)}. ${"word ".repeat(26)}.`,
      "procedural",
    );
    const noteLengths = noteFindings.filter(({ rule }) => rule === "5.1" || rule === "6.3");
    expect(noteLengths).toHaveLength(1);
    expect(noteLengths[0]?.rule).toBe("6.3");
    // Source p. 87: safety label is metadata, not part of the 20 words.
    const source =
      "CAUTION: WHEN YOU REMOVE THE SHROUD (26), BE CAREFUL NOT TO CAUSE\nDAMAGE TO THE SURFACE OF THE FLANGE ASSEMBLY (22).";
    expect(rules(source, "descriptive")).not.toContain("5.1");
  });

  test("unsupported structures require manual review", () => {
    for (const text of [
      "| Label | Value |",
      "> Quoted block",
      "Read (the label.",
      "Read [the label][ref].",
      "Read `the label.",
    ]) {
      expect(rules(text)).toContain("manual");
    }
  });

  test("unknown semantics are not silently collapsed", () => {
    expect(wordCount("The unit weighs 20 kgf.")).toBe(5);
    expect(wordCount("Refer to [Testing and Fault Isolation](manual).")).toBe(6);
    expect(wordCount("Read `arbitrary inline prose`.")).toBe(4);
    expect(limits).toContain("unmarked titles");
    expect(limits).toContain("units require manual review");
  });

  Testing.effect("CLI handles --help, stdin, and files", () =>
    Effect.gen(function* () {
      const help = yield* runCli(["--help"]);
      expect(Number(help.exitCode)).toBe(0);
      expect(help.stdout).toContain("Heuristic");

      for (const mode of ["procedural", "descriptive"] as const) {
        const result = yield* runCli(["--mode", mode], "Don't open it.");
        expect(Number(result.exitCode)).toBe(1);
        expect(result.stdout).toContain("<stdin>:1: R4.2");
        expect(result.stdout).toContain("manual review");
      }

      const empty = yield* runCli(["--mode", "descriptive", "/dev/null"]);
      expect(Number(empty.exitCode)).toBe(0);
      expect(empty.stdout).toContain("No structural candidate");
      expect(empty.stdout).toContain("not an STE compliance");
    }),
  );
});
