/**
 * Pure encoder for Tangram CLI `-A` argument expressions.
 *
 * Emits `TangramRef` values as bare artifact IDs (`fil_...` / `dir_...`),
 * JSON-encodes scalars, recursively formats arrays and objects, and omits
 * `undefined` object fields.
 */

/** Tagged Tangram artifact ID reference (`fil_...` / `dir_...`) for `-A` encoding. */
export type TangramRef = {
  readonly _tag: "TangramRef";
  readonly id: string;
};

/**
 * Wrap a bare Tangram artifact ID so `encodeTangramValue` emits it unquoted.
 * @param id - Bare Tangram artifact ID (`fil_...` or `dir_...`).
 * @returns Tagged `TangramRef` wrapper.
 */
export const tgRef = (id: string): TangramRef => ({ _tag: "TangramRef", id });

/** Value accepted by `encodeTangramValue` for Tangram CLI `-A` expressions. */
export type TangramArgValue =
  | string
  | number
  | boolean
  | TangramRef
  | readonly TangramArgValue[]
  | { readonly [key: string]: TangramArgValue | undefined };

const isArgArray = (value: TangramArgValue): value is readonly TangramArgValue[] =>
  Array.isArray(value);

const isTangramRef = (value: TangramArgValue): value is TangramRef =>
  typeof value === "object" &&
  !Array.isArray(value) &&
  "_tag" in value &&
  value._tag === "TangramRef";

/**
 * Encode a structured value as a Tangram CLI `-A` expression, emitting
 * `TangramRef` values as bare artifact IDs and omitting `undefined` object fields.
 * @param value - Structured Tangram argument value.
 * @returns Tangram `-A` expression string.
 */
export const encodeTangramValue = (value: TangramArgValue): string => {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (isArgArray(value)) {
    return `[${value.map((item) => encodeTangramValue(item)).join(", ")}]`;
  }
  if (isTangramRef(value)) {
    return value.id;
  }
  const fields = Object.entries(value).flatMap(([key, entry]) =>
    entry === undefined ? [] : [`${JSON.stringify(key)}: ${encodeTangramValue(entry)}`],
  );
  return fields.length === 0 ? "{}" : `{ ${fields.join(", ")} }`;
};
