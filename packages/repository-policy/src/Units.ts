import { Array } from "effect";

const unitDepth = 2;
export const unitsOf = (files: readonly string[]): readonly string[] =>
  Array.dedupe(
    files
      .filter((file) => /^(?:packages|apps)\/[^/]+\//u.test(file))
      .map((file) => file.split("/").slice(0, unitDepth).join("/")),
  ).toSorted();
