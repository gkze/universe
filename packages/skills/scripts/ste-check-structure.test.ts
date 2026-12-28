/**
 * Behavior regressions; source examples are from ASD-STE100 Issue 9 pp. 87–114.
 */
import { checkText, limits, sentences, sourceLines, wordCount } from "#ste-check-structure";
import { describe, test } from "node:test";
import type { Mode } from "#ste-check-structure";
import assert from "node:assert/strict";
import { once } from "node:events";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";
import { text as streamText } from "node:stream/consumers";

const rules = (text: string, mode: Mode = "procedural"): readonly string[] =>
  checkText(text, mode).map(({ rule }) => rule);

const runCli = async (
  args: readonly string[],
  input?: string,
): Promise<{ readonly exitCode: number; readonly stdout: string }> => {
  const script = path.join(import.meta.dirname, "ste-check-structure.ts");
  const child = spawn(process.execPath, [script, ...args], {
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  if (input !== undefined && child.stdin !== null) {
    child.stdin.end(input);
  }
  const [stdout] = await Promise.all([
    child.stdout === null ? Promise.resolve("") : streamText(child.stdout),
    once(child, "close"),
  ]);
  return { exitCode: child.exitCode ?? 1, stdout };
};

const wordCountExamples: readonly (readonly [string, number])[] = [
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

void describe("ste-check-structure", () => {
  for (const [text, expected] of wordCountExamples) {
    void test(`wordCount(${JSON.stringify(text)}) === ${String(expected)}`, () => {
      assert.equal(wordCount(text), expected);
    });
  }

  void test("soft wrap does not change length or paragraph count", () => {
    const text =
      "Put preservation oil into the unit through the vent hole until the oil level is approximately 6 mm (0.24 inches) below the surface of the flange cover.";
    const wrapped = text
      .replace(" through", "\nthrough")
      .replace(" approximately", "\napproximately");
    assert.deepEqual(rules(text), rules(wrapped));
    assert.ok(rules(wrapped).includes("5.1"));
    assert.ok(!rules(text.split(" ").join("\n"), "descriptive").includes("6.6"));
    assert.ok(
      rules(Array.from({ length: 7 }, () => "The valve opens.").join(" "), "descriptive").includes(
        "6.6",
      ),
    );
  });

  void test("visible link and code words are counted", () => {
    assert.deepEqual(
      [
        "Read [the full installation procedure](https://example.test/path).",
        "Read `the full installation procedure`.",
      ].map((text) => wordCount(text)),
      [5, 5],
    );
    assert.ok(rules(`Read \`${"word ".repeat(21)}\`.`).includes("5.1"));
    assert.ok(rules("[Don't open it](https://example.test).").includes("4.2"));
    assert.deepEqual(rules("Read [the label](https://example.test/should;etc.)."), []);
  });

  void test("immutable quotes and code are excluded from grammar checks", () => {
    const content = "don't; it has opened and is running when it could move, e.g. now";
    const blocked = new Set(["4.2", "8.1", "3.4", "3.5", "5.4", "1.2/1.3/1.4", "GR-6"]);
    const delimiters = [
      ['"', '"'],
      ["“", "”"],
      ["'", "'"],
      ["‘", "’"],
      ["`", "`"],
    ] as const;
    assert.equal(
      delimiters.every(
        ([opening, closing]) =>
          !rules(`Read ${opening}${content}${closing}.`).some((rule) => blocked.has(rule)),
      ),
      true,
    );
    assert.equal(wordCount(`Read "${content}".`), 2);
    assert.ok(rules("Don't open it.").includes("4.2"));
  });

  void test("parentheses keep grammar checks and verify inner length", () => {
    const text = "Read (don't open it; it is running when it could move).";
    const found = new Set(rules(text));
    assert.equal(
      ["4.2", "8.1", "3.5", "1.2/1.3/1.4"].every((expected) => found.has(expected)),
      true,
    );
    const nested = `Read (the label (${"word ".repeat(21)})).`;
    assert.equal(wordCount(nested), 2);
    const lengths = checkText(nested, "procedural").filter(({ rule }) => rule === "5.1");
    assert.equal(lengths.length, 1);
    assert.equal(lengths[0]?.message.includes("Parenthetical"), true);
  });

  void test("rule 8.4 list units and rule 6.6 fragments", () => {
    const lead =
      "To extinguish a possible fire, portable fire extinguishers are installed\nin these areas:";
    const items =
      "\n- The cockpit\n- The cabin\n- The cabin sub-compartment\n- The crew rest compartment.";
    assert.deepEqual(
      sentences(sourceLines(lead + items)).map(([, sentence]) => wordCount(sentence)),
      [13, 2, 2, 3, 4],
    );
    const listMarkerResults = ["-", "1.", "A.", "(1)"].map((marker) => {
      const text = `${lead}\n${Array.from({ length: 7 }, () => `${marker} A part`).join("\n")}`;
      const findings = checkText(text, "descriptive").filter(({ rule }) => rule === "6.6");
      return { count: findings.length, message: findings[0]?.message ?? "" };
    });
    assert.equal(
      listMarkerResults.every(
        ({ count, message }) => count === 1 && message.includes("Manual review"),
      ),
      true,
    );
    assert.ok(
      rules(`Check these:\n- ${"word ".repeat(12)}\n  ${"word ".repeat(10)}`).includes("5.1"),
    );
    assert.ok(rules(`${"word ".repeat(21)}:\n- Short item`).includes("5.1"));
    assert.ok(rules(`${"word ".repeat(10)}: ${"word ".repeat(12)}`).includes("5.1"));
  });

  void test("modals are vocabulary candidates, not blanket violations", () => {
    const modalSamples = [
      "Previously, the unit could operate.",
      "The unit could fail.",
      "The unit should operate.",
    ];
    assert.equal(
      modalSamples.every((text) => {
        const findings = checkText(text, "descriptive");
        const modal = findings.find(({ rule }) => rule === "1.2/1.3/1.4");
        return (
          !findings.some(({ rule }) => rule === "3.2") &&
          (modal?.message.includes("permitted as past CAN") ?? false)
        );
      }),
      true,
    );
    const latin = checkText("Use tools, e.g. pliers.", "procedural").find(
      ({ rule }) => rule === "GR-6",
    );
    assert.equal(latin?.message.includes("Recommendation"), true);
  });

  void test("locations, boundaries, notes, and modes", () => {
    const text = "# Heading\n\nThe valve opens.\nDon't close it.";
    const contraction = checkText(text, "procedural").find(({ rule }) => rule === "4.2");
    assert.equal(contraction?.line, 4);
    assert.deepEqual(sentences(sourceLines("Read it.\n```\nDon't do it;\n```\nClose it.")), [
      [1, "Read it."],
      [5, "Close it."],
    ]);
    assert.deepEqual(sentences(sourceLines("Read it.\n```\n~~~\nDon't do it;\n```\nClose it.")), [
      [1, "Read it."],
      [6, "Close it."],
    ]);
    assert.ok(!rules(`NOTE: ${"word ".repeat(21)}.`).includes("5.1"));
    assert.ok(rules(`${"word ".repeat(21)}.`).includes("5.1"));
    assert.ok(!rules(`${"word ".repeat(25)}.`, "descriptive").includes("6.3"));
    assert.ok(rules(`${"word ".repeat(26)}.`, "descriptive").includes("6.3"));
  });

  void test("safety and note limits apply to every sentence", () => {
    const safetyResults = ["WARNING", "CAUTION"].map((label) => {
      const findings = checkText(
        `${label}: ${"word ".repeat(20)}. ${"word ".repeat(21)}.`,
        "descriptive",
      );
      return findings.filter(({ rule }) => rule === "5.1" || rule === "6.3");
    });
    assert.equal(
      safetyResults.every(
        (lengths) =>
          lengths.length === 1 &&
          lengths[0]?.rule === "5.1" &&
          lengths[0]?.message.includes("21 words"),
      ),
      true,
    );
    const noteFindings = checkText(
      `NOTE: ${"word ".repeat(25)}. ${"word ".repeat(26)}.`,
      "procedural",
    );
    const noteLengths = noteFindings.filter(({ rule }) => rule === "5.1" || rule === "6.3");
    assert.equal(noteLengths.length, 1);
    assert.equal(noteLengths[0]?.rule, "6.3");
    // Source p. 87: safety label is metadata, not part of the 20 words.
    const source =
      "CAUTION: WHEN YOU REMOVE THE SHROUD (26), BE CAREFUL NOT TO CAUSE\nDAMAGE TO THE SURFACE OF THE FLANGE ASSEMBLY (22).";
    assert.ok(!rules(source, "descriptive").includes("5.1"));
  });

  for (const text of [
    "| Label | Value |",
    "> Quoted block",
    "Read (the label.",
    "Read [the label][ref].",
    "Read `the label.",
  ]) {
    void test(`unsupported structure ${JSON.stringify(text)} requires manual review`, () => {
      assert.ok(rules(text).includes("manual"));
    });
  }

  void test("unknown semantics are not silently collapsed", () => {
    assert.equal(wordCount("The unit weighs 20 kgf."), 5);
    assert.equal(wordCount("Refer to [Testing and Fault Isolation](manual)."), 6);
    assert.equal(wordCount("Read `arbitrary inline prose`."), 4);
    assert.ok(limits.includes("unmarked titles"));
    assert.ok(limits.includes("units require manual review"));
  });

  void test("CLI handles --help, stdin, and files", async () => {
    const help = await runCli(["--help"]);
    assert.equal(help.exitCode, 0);
    assert.ok(help.stdout.includes("Heuristic"));

    for (const mode of ["procedural", "descriptive"] as const) {
      // eslint-disable-next-line no-await-in-loop
      const result = await runCli(["--mode", mode], "Don't open it.");
      assert.equal(result.exitCode, 1);
      assert.ok(result.stdout.includes("<stdin>:1: R4.2"));
      assert.ok(result.stdout.includes("manual review"));
    }

    const empty = await runCli(["--mode", "descriptive", "/dev/null"]);
    assert.equal(empty.exitCode, 0);
    assert.ok(empty.stdout.includes("No structural candidate"));
    assert.ok(empty.stdout.includes("not an STE compliance"));
  });
});
