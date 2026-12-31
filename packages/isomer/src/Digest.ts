/**
 * Canonical SHA-256 hex digest schema and pure hashing helper shared across
 * Isomer verification, activation, composition, and transfer modules.
 */
import { Schema } from "effect";

export const Digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
export type Digest = typeof Digest.Type;

export const sha256Hex = (input: string | Uint8Array): Digest => {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(input);
  return hasher.digest("hex");
};

const before = -1;
const after = 1;
export const compareCodeUnits = (left: string, right: string): number => {
  if (left < right) {
    return before;
  }
  if (left > right) {
    return after;
  }
  return 0;
};
