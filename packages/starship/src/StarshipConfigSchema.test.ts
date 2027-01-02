/**
 * Pure schema tests verifying the generated `StarshipConfigSchema`.
 */
import { Option, Schema } from "effect";
import { describe, expect, test } from "bun:test";
import { StarshipConfigSchema } from "#StarshipConfigSchema";

describe("StarshipConfigSchema", () => {
  test("validates Starship palette configs with the generated Effect Schema", () => {
    const decode = Schema.decodeUnknownOption(StarshipConfigSchema);
    expect(
      Option.isSome(
        decode({
          palette: "catppuccin_frappe",
          add_newline: true,
          palettes: { catppuccin_frappe: { mauve: "#ca9ee6" } },
        }),
      ),
    ).toBe(true);
    expect(Option.isNone(decode({ add_newline: "not-a-boolean" }))).toBe(true);
  });
});
