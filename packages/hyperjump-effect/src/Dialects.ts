/**
 * Declarative dialect and format pack loaders for `@hyperjump/json-schema`.
 *
 * Hyperjump registers each JSON Schema / OpenAPI dialect and format pack as a
 * module side effect. This module models them as typed data tables so callers
 * can load a specific subset or every supported dialect deterministically.
 */
import { Effect } from "effect";
import type { HyperjumpFailure } from "#Errors";
import { tryPromise } from "#Errors";

export type { JsonSchemaV1 } from "@hyperjump/json-schema";
export type { JsonSchemaDraft04 } from "@hyperjump/json-schema/draft-04";
export type { JsonSchemaDraft06 } from "@hyperjump/json-schema/draft-06";
export type { JsonSchemaDraft07 } from "@hyperjump/json-schema/draft-07";
export type { JsonSchemaDraft201909 } from "@hyperjump/json-schema/draft-2019-09";
export type {
  JsonSchemaDraft202012,
  JsonSchemaDraft202012Object,
} from "@hyperjump/json-schema/draft-2020-12";
export type { OasSchema30, OpenApi30 as OpenAPI30 } from "@hyperjump/json-schema/openapi-3-0";
export type { OasSchema31, OpenApi as OpenAPI31 } from "@hyperjump/json-schema/openapi-3-1";
export type { OasSchema32, OpenApi as OpenAPI32 } from "@hyperjump/json-schema/openapi-3-2";

/* oxlint-disable typescript/promise-function-async -- Effect owns the dynamic module loads. */
const dialectLoaders = {
  v1: () => import("@hyperjump/json-schema"),
  "draft-04": () => import("@hyperjump/json-schema/draft-04"),
  "draft-06": () => import("@hyperjump/json-schema/draft-06"),
  "draft-07": () => import("@hyperjump/json-schema/draft-07"),
  "draft-2019-09": () => import("@hyperjump/json-schema/draft-2019-09"),
  "draft-2020-12": () => import("@hyperjump/json-schema/draft-2020-12"),
  "openapi-3-0": () => import("@hyperjump/json-schema/openapi-3-0"),
  "openapi-3-1": () => import("@hyperjump/json-schema/openapi-3-1"),
  "openapi-3-2": () => import("@hyperjump/json-schema/openapi-3-2"),
} as const satisfies Record<string, () => Promise<unknown>>;

const formatSpecifiers = {
  lite: "@hyperjump/json-schema/formats-lite",
  full: "@hyperjump/json-schema/formats",
} as const;

const importModule = (specifier: string): Promise<unknown> => import(specifier);
/* oxlint-enable typescript/promise-function-async */

/** Built-in JSON Schema and OpenAPI dialect packs shipped by Hyperjump. */
export type Dialect = keyof typeof dialectLoaders;

/** Canonical dialect URI for each built-in {@link Dialect}. */
export const dialectURIs: Readonly<Record<Dialect, string>> = {
  v1: "https://json-schema.org/v1",
  "draft-04": "http://json-schema.org/draft-04/schema#",
  "draft-06": "http://json-schema.org/draft-06/schema#",
  "draft-07": "http://json-schema.org/draft-07/schema#",
  "draft-2019-09": "https://json-schema.org/draft/2019-09/schema",
  "draft-2020-12": "https://json-schema.org/draft/2020-12/schema",
  "openapi-3-0": "https://spec.openapis.org/oas/3.0/dialect/base",
  "openapi-3-1": "https://spec.openapis.org/oas/3.1/dialect/base",
  "openapi-3-2": "https://spec.openapis.org/oas/3.2/dialect/base",
};

/** Every built-in {@link Dialect} in declaration order. */
export const allDialects: readonly Dialect[] = [
  "v1",
  "draft-04",
  "draft-06",
  "draft-07",
  "draft-2019-09",
  "draft-2020-12",
  "openapi-3-0",
  "openapi-3-1",
  "openapi-3-2",
];

/** Format assertion packs shipped by Hyperjump (`lite` or `full`). */
export type FormatPack = keyof typeof formatSpecifiers;

/**
 * Load a single built-in dialect pack into Hyperjump's registry.
 * @param dialect - Dialect pack identifier.
 * @returns An Effect completing once the dialect module has registered.
 */
export const loadDialectPack = (dialect: Dialect): Effect.Effect<void, HyperjumpFailure> =>
  tryPromise(`loadDialectPack(${dialect})`, dialectLoaders[dialect]).pipe(Effect.asVoid);

/**
 * Load a set of built-in dialect packs into Hyperjump's registry.
 * @param dialects - Dialect pack identifiers to register.
 * @returns An Effect completing once every requested dialect has registered.
 */
export const loadDialectPacks = (
  dialects: readonly Dialect[],
): Effect.Effect<void, HyperjumpFailure> =>
  Effect.forEach(dialects, loadDialectPack, { discard: true });

/** Load every built-in JSON Schema and OpenAPI dialect pack. */
export const loadAllDialects: Effect.Effect<void, HyperjumpFailure> = loadDialectPacks(allDialects);

/**
 * Load a built-in format validation pack (`lite` or `full`).
 * @param pack - Format pack to register.
 * @returns An Effect completing once the format handlers are registered.
 */
export const loadFormats = (pack: FormatPack): Effect.Effect<void, HyperjumpFailure> =>
  tryPromise(`loadFormats(${pack})`, importModule.bind(undefined, formatSpecifiers[pack])).pipe(
    Effect.asVoid,
  );
