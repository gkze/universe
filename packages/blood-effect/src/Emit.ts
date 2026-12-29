/**
 * Build TypeScript syntax trees for every declaration in a Blood service.
 */
import { Array, Effect } from "effect";
import type { Expression, ParameterDeclaration, Statement, TypeNode } from "tsrs/ast";
import { InvalidExport, isRuntime } from "#Exports";
import { NodeFlags, SyntaxKind, TokenFlags, factory } from "tsrs/ast";
import { API } from "tsrs/async";
import type { Signature } from "#Exports";

// Names available to a PascalCase service depend on the emitted module.
const values = ["Context", "Layer"] as const;
const effectTypes = ["Effect"] as const;
const runtimeTypes = ["Invoke"] as const;
const symbolsType = "Symbols";
const resultType = "ReturnType";
const urlType = "URL";
const reserved = new Set<string>([
  ...values,
  ...effectTypes,
  ...runtimeTypes,
  symbolsType,
  resultType,
  urlType,
]);
const id = factory.createIdentifier;
const token = factory.createToken;
const literal = (text: string) => factory.createStringLiteral(text, TokenFlags.None);
const typeRef = (name: string) => factory.createTypeReferenceNode(id(name));
const member = (object: Expression, name: string) =>
  factory.createPropertyAccessExpression(object, undefined, id(name), NodeFlags.None);
const moduleUrl = () =>
  member(factory.createMetaProperty(SyntaxKind.ImportKeyword, id("meta")), "url");
const call = (target: Expression, args: readonly Expression[], types?: readonly TypeNode[]) =>
  factory.createCallExpression(target, undefined, types, args, NodeFlags.None);
const parameter = (name: string, type?: TypeNode) =>
  factory.createParameterDeclaration(undefined, undefined, id(name), undefined, type);
const arrow = (parameters: readonly ParameterDeclaration[], body: Expression) =>
  factory.createArrowFunction(
    undefined,
    undefined,
    parameters,
    undefined,
    token(SyntaxKind.EqualsGreaterThanToken),
    body,
  );
const property = (name: string, value: Expression) => {
  const key = name === "__proto__" ? factory.createComputedPropertyName(literal(name)) : id(name);
  return factory.createPropertyAssignment(undefined, key, undefined, undefined, value);
};
const constant = (name: string, value: Expression, exported = false) => {
  const variable = factory.createVariableDeclaration(id(name), undefined, undefined, value);
  return factory.createVariableStatement(
    exported ? [token(SyntaxKind.ExportKeyword)] : undefined,
    factory.createVariableDeclarationList([variable], NodeFlags.Const),
  );
};
const imports = (from: string, names: readonly string[], types = false) => {
  const specifiers = names.map((name) => factory.createImportSpecifier(false, undefined, id(name)));
  const clause = factory.createImportClause(
    types ? SyntaxKind.TypeKeyword : undefined,
    undefined,
    factory.createNamedImports(specifiers),
  );
  return factory.createImportDeclaration(undefined, clause, literal(from));
};

const descriptor = ({ name, parameters, returns }: Signature) => {
  const args = parameters.flatMap((param) => (param.slice ? [param.abi, "u64"] : [param.abi]));
  const inputs = factory.createArrayLiteralExpression(args.map((abi) => literal(abi)));
  const fields = [property("args", inputs), property("returns", literal(returns))];
  return property(name, factory.createObjectLiteralExpression(fields));
};

const loader = (library: string, signatures: readonly Signature[]) => {
  const url = factory.createNewExpression(id(urlType), undefined, [literal(library), moduleUrl()]);
  const descriptors = factory.createObjectLiteralExpression(
    signatures.map((fn) => descriptor(fn)),
    true,
  );
  const symbols = member(call(id("dlopen"), [url, descriptors]), "symbols");
  return constant("load", arrow([], symbols));
};

type Input = Signature["parameters"][number];
const inputType = (type: string) => {
  if (type === "number") {
    return factory.createKeywordTypeNode(SyntaxKind.NumberKeyword);
  }
  if (type === "bigint") {
    return factory.createKeywordTypeNode(SyntaxKind.BigIntKeyword);
  }
  return typeRef(type);
};
const field = ({ name, type }: Input) =>
  factory.createPropertySignatureDeclaration(
    [token(SyntaxKind.ReadonlyKeyword)],
    id(name),
    undefined,
    inputType(type),
  );
const argument = ({ name, slice }: Input) => {
  const value = member(id("args"), name);
  return slice ? factory.createSpreadElement(call(id("slice"), [value])) : value;
};
const capture = (parameters: readonly Input[]) => {
  const fields = parameters.map(({ name }) => property(name, member(id("input"), name)));
  const value =
    fields.length === 0
      ? id("undefined")
      : factory.createParenthesizedExpression(factory.createObjectLiteralExpression(fields));
  return arrow([], value);
};
const guards = (parameters: readonly Input[]) => {
  const [first, ...rest] = parameters
    .filter((param) => param.slice)
    .map(({ name, type }): Expression =>
      call(id("isSlice"), [member(id("args"), name), literal(type)]),
    );
  if (first === undefined) {
    return [];
  }
  const valid = Array.reduce(rest, first, (left, right) =>
    factory.createBinaryExpression(
      undefined,
      left,
      undefined,
      token(SyntaxKind.AmpersandAmpersandToken),
      right,
    ),
  );
  return [property("valid", arrow([parameter("args")], valid))];
};
const binding = (name: string) => `bind_${name}`;
const method = ({ name, parameters }: Signature) => {
  const fields = parameters.map((param) => field(param));
  const input =
    fields.length === 0 ? [] : [parameter("input", factory.createTypeLiteralNode(fields))];
  const native = call(
    member(id("symbols"), name),
    parameters.map((param) => argument(param)),
  );
  const execute = arrow(fields.length === 0 ? [] : [parameter("args")], native);
  const implementation = factory.createObjectLiteralExpression(
    [property("read", capture(parameters)), property("run", execute), ...guards(parameters)],
    true,
  );
  const invoke = call(id("invoke"), [literal(name), implementation]);
  const args = [parameter("symbols", typeRef(symbolsType)), parameter("invoke", typeRef("Invoke"))];
  return constant(binding(name), arrow(args, arrow(input, invoke)));
};

const make = (methods: readonly Signature[]) => {
  const properties = methods.map(({ name }) => {
    const bindMethod = id(binding(name));
    return property(name, call(bindMethod, [id("symbols"), id("invoke")]));
  });
  const body = factory.createParenthesizedExpression(
    factory.createObjectLiteralExpression(properties, true),
  );
  const bind = arrow([parameter("symbols"), parameter("invoke")], body);
  return constant("make", call(id("library"), [id("load"), bind]));
};

const serviceClass = (name: string) => {
  const success = factory.createQualifiedName(id("Effect"), id("Success"));
  const shape = factory.createTypeReferenceNode(success, [factory.createTypeQueryNode(id("make"))]);
  const service = call(member(id("Context"), "Service"), [], [typeRef(name), shape]);
  const base = factory.createExpressionWithTypeArguments(call(service, [moduleUrl()]));
  const heritage = factory.createHeritageClause(SyntaxKind.ExtendsKeyword, [base]);
  return factory.createClassDeclaration(
    [token(SyntaxKind.ExportKeyword)],
    id(name),
    undefined,
    [heritage],
    [],
  );
};

const sections = (signatures: readonly Signature[], service: string, library: string) => {
  const methods = signatures.filter(({ name }) => !isRuntime(name));
  const slices = methods.some((fn) => fn.parameters.some((param) => param.slice));
  const runtime = "@universe/blood-effect/Runtime";
  const symbols = factory.createTypeReferenceNode(id(resultType), [
    factory.createTypeQueryNode(id("load")),
  ]);
  const live = call(member(id("Layer"), "effect"), [id(service), id("make")]);
  return [
    [
      imports("effect", values),
      imports(runtime, slices ? ["isSlice", "library", "slice"] : ["library"]),
      imports("effect", effectTypes, true),
      imports(runtime, runtimeTypes, true),
      imports("bun:ffi", ["dlopen"]),
    ],
    [
      loader(library, signatures),
      factory.createTypeAliasDeclaration(undefined, id(symbolsType), undefined, symbols),
    ],
    ...methods.map((fn) => [method(fn)]),
    [make(methods)],
    [serviceClass(service), constant(`${service}Live`, live, true)],
  ] as const;
};

const failure = (cause: unknown) =>
  new InvalidExport({ message: `Cannot emit Blood service. ${String(cause)}` });

// Oxfmt preserves blank lines between sections, including the required
// separation after imports. Only the compiler writes source and comments.
const print = ({ printer }: API, groups: ReturnType<typeof sections>) => {
  const emitContext = printer.createEmitContext();
  emitContext.addSyntheticLeadingComment(
    groups[0][0],
    SyntaxKind.MultiLineCommentTrivia,
    "* Generated by blood-effect from the Blood compiler header. Do not edit. ",
    true,
    false,
  );
  const statement = (node: Statement) =>
    Effect.tryPromise({
      try: printer.printNode.bind(printer, node, { emitContext }),
      catch: failure,
    });
  const section = (nodes: readonly Statement[]) =>
    Effect.forEach(nodes, statement).pipe(Effect.map(Array.join("\n")));
  return Effect.forEach(groups, section).pipe(Effect.map(Array.join("\n\n")));
};

export const emit = (
  signatures: readonly Signature[],
  service: string,
  library: string,
): Effect.Effect<string, InvalidExport> => {
  if (
    reserved.has(service) ||
    signatures.some((fn) => fn.parameters.some((param) => param.type === service))
  ) {
    return Effect.fail(
      new InvalidExport({ message: `Service name shadows a generated identifier: ${service}` }),
    );
  }
  return Effect.acquireUseRelease(
    Effect.try({ try: () => new API(), catch: failure }),
    (api) => print(api, sections(signatures, service, library)),
    (api) => Effect.tryPromise({ try: api.close.bind(api), catch: failure }),
  );
};
