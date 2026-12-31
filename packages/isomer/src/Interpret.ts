/**
 * Interpret the small declarative subset accepted in a project manifest.
 * Manifest resolves imports. No AST node can invoke a project function,
 * consult a global or obtain a reference to a host function.
 */
import type {
  ArrayExpression,
  CallExpression,
  Expression,
  ImportDeclaration,
  MemberExpression,
  ObjectExpression,
  Program,
  VariableDeclaration,
} from "acorn";
import { Data, Effect, Predicate } from "effect";
import type { FileSystem, Path } from "effect";
import { construct, providers } from "#Construct";
import { Declaration } from "#Declaration";

export class InvalidManifest extends Data.TaggedError("InvalidManifest")<{
  readonly message: string;
}> {}

export const invalid = (message: string): InvalidManifest => new InvalidManifest({ message });
export type Names = ReadonlyMap<string, unknown>;
type Result<Value> = Effect.Effect<Value, InvalidManifest, FileSystem.FileSystem | Path.Path>;
type Scope = {
  readonly charge: (size: number) => boolean;
  readonly factories: Map<string, string>;
  readonly values: Map<string, unknown>;
  readonly exports: Map<string, unknown>;
};

const maxDepth = 48;
const single = 1;
const unsupported = invalid("Unsupported declaration or missing binding");
const factory = (scope: Scope, node: Expression) => {
  if (node.type === "Identifier") {
    return scope.factories.get(node.name);
  }
  if (
    node.type !== "MemberExpression" ||
    node.computed ||
    node.optional ||
    node.object.type !== "Identifier" ||
    node.property.type !== "Identifier"
  ) {
    return "";
  }
  return `${scope.factories.get(node.object.name)}.${node.property.name}`;
};

type Visit = (node: Expression) => Result<unknown>;

const record = (node: ObjectExpression, visit: Visit): Result<unknown> =>
  Effect.gen(function* () {
    const values = new Map<string, unknown>();
    for (const field of node.properties) {
      if (field.type !== "Property" || field.method || field.kind !== "init") {
        return yield* unsupported;
      }
      const key = field.key.type === "Literal" ? field.key.value : undefined;
      const name = field.key.type === "Identifier" && !field.computed ? field.key.name : key;
      if (
        typeof name !== "string" ||
        values.has(name) ||
        (name === "__proto__" && !field.computed)
      ) {
        return yield* unsupported;
      }
      values.set(name, yield* visit(field.value));
    }
    return Object.freeze(Object.fromEntries(values));
  });

const member = (scope: Scope, node: MemberExpression): Result<unknown> => {
  const value = node.object.type === "Identifier" ? scope.values.get(node.object.name) : undefined;
  const identifier =
    !node.computed && node.property.type === "Identifier" ? node.property.name : undefined;
  const key = node.computed && node.property.type === "Literal" ? node.property.value : identifier;
  if (
    node.optional ||
    typeof key !== "string" ||
    !Predicate.isObject(value) ||
    value instanceof Declaration ||
    !Object.hasOwn(value, key)
  ) {
    return Effect.fail(unsupported);
  }
  return Effect.succeed(value[key]);
};

const call = (scope: Scope, node: CallExpression, visit: Visit): Result<unknown> => {
  const name = node.callee.type === "Super" ? undefined : factory(scope, node.callee);
  const [arg] = node.arguments;
  if (
    name === undefined ||
    node.optional ||
    !arg ||
    arg.type === "SpreadElement" ||
    node.arguments.length !== single
  ) {
    return Effect.fail(unsupported);
  }
  return visit(arg).pipe(
    Effect.flatMap((value) => construct(scope.charge, name, value).pipe(Effect.mapError(invalid))),
  );
};

const literal = (scope: Scope, node: Expression): Result<unknown> => {
  if (node.type === "Identifier" && scope.values.has(node.name)) {
    return Effect.succeed(scope.values.get(node.name));
  }
  return node.type === "Literal" && typeof node.value === "string"
    ? Effect.succeed(node.value)
    : Effect.fail(unsupported);
};

const strings = (scope: Scope, node: ArrayExpression): Result<unknown> => {
  const items: string[] = [];
  if (!scope.charge(node.elements.length)) {
    return Effect.fail(unsupported);
  }
  for (const item of node.elements) {
    if (item?.type !== "Literal" || typeof item.value !== "string") {
      return Effect.fail(unsupported);
    }
    items.push(item.value);
  }
  return Effect.succeed(Object.freeze(items));
};

const expression = (scope: Scope, node: Expression, depth = 0): Result<unknown> => {
  if (depth >= maxDepth) {
    return Effect.fail(unsupported);
  }
  const visit: Visit = (child) => expression(scope, child, depth + 1);
  if (node.type === "ArrayExpression") {
    return strings(scope, node);
  }
  if (node.type === "ObjectExpression") {
    return record(node, visit);
  }
  if (node.type === "MemberExpression") {
    return member(scope, node);
  }
  return node.type === "CallExpression" ? call(scope, node, visit) : literal(scope, node);
};

type Resolve = (specifier: string) => Result<Names>;
const link = (
  scope: Scope,
  item: ImportDeclaration["specifiers"][number],
  { names, allowed }: { readonly names?: Names; readonly allowed?: readonly string[] },
) =>
  Effect.gen(function* () {
    if (
      item.type !== "ImportSpecifier" ||
      item.imported.type !== "Identifier" ||
      item.local.name === "Object"
    ) {
      yield* unsupported;
    } else if (names?.has(item.imported.name) === true) {
      scope.values.set(item.local.name, names.get(item.imported.name));
    } else if (names === undefined && allowed?.includes(item.imported.name) === true) {
      scope.factories.set(item.local.name, item.imported.name);
    } else {
      yield* unsupported;
    }
  });

const bind = (scope: Scope, node: ImportDeclaration, resolve: Resolve) =>
  Effect.gen(function* () {
    const specifier = node.source.value;
    if (typeof specifier !== "string" || node.specifiers.length === 0) {
      yield* unsupported;
    } else {
      const source = Object.hasOwn(providers, specifier)
        ? { allowed: providers[specifier] ?? [] }
        : { names: yield* resolve(specifier) };
      yield* Effect.forEach(node.specifiers, (item) => link(scope, item, source), {
        discard: true,
      });
    }
  });

const declare = (scope: Scope, node: VariableDeclaration, exported: boolean) =>
  Effect.gen(function* () {
    for (const binding of node.declarations) {
      if (binding.id.type !== "Identifier" || binding.id.name === "Object" || !binding.init) {
        yield* unsupported;
      } else {
        const value = yield* expression(scope, binding.init);
        scope.values.set(binding.id.name, value);
        if (exported) {
          scope.exports.set(binding.id.name, value);
        }
      }
    }
  });

export const interpret = (
  program: Program,
  charge: Scope["charge"],
  resolve: Resolve,
): Result<Names> =>
  Effect.gen(function* () {
    const scope: Scope = {
      charge,
      factories: new Map([["Object", "Object"]]),
      values: new Map(),
      exports: new Map(),
    };
    for (const statement of program.body) {
      if (statement.type === "ImportDeclaration") {
        yield* bind(scope, statement, resolve);
      } else {
        const exported = statement.type === "ExportNamedDeclaration";
        const node = exported ? statement.declaration : statement;
        if (node?.type !== "VariableDeclaration" || node.kind !== "const") {
          return yield* unsupported;
        }
        yield* declare(scope, node, exported);
      }
    }
    return scope.exports;
  });
