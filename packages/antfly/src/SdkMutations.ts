/**
 * Compare changed contracts with independent native reference modes.
 */
import { Effect, FileSystem } from "effect";
import { assemble, runtimePackages } from "#SdkBuild";
import { contentsId, inspect } from "#SdkModes";
import type { Inputs } from "#SdkInputs";
import { reference as direct } from "#SdkReference";
import { requireSdk } from "#SdkInputs";

const simple = "{type: integer}";
const overlap = "{oneOf: [{type: integer}, {type: number, minimum: 1}]}";
const document = (route: string, title: string, shape: string) => `openapi: 3.0.3
info: {title: ${title}, version: '1'}
paths:
  ${route}:
    post:
      operationId: updateEntry
      requestBody:
        content:
          application/json:
            schema: ${shape}
      responses:
        '201': {description: Created}
`;

const base = {
  route: "/records",
  title: "Before",
  validators: false,
};
const renamed = { ...base, title: "After" };
const wire = { ...renamed, route: "/revisions" };
const changes = [
  { ...base, change: "cold" },
  { ...renamed, change: "metadata" },
  { ...wire, change: "wire" },
  { ...wire, change: "validator-in", validators: true },
  { ...wire, change: "validator-out" },
  { ...wire, change: "runtime" },
  { ...wire, change: "unrelated" },
] as const;
type Case = (typeof changes)[number];

const edit = Effect.fn("antfly.edit")(function* (root: string, name: Case["change"]) {
  const fs = yield* FileSystem.FileSystem;
  if (name === "runtime" || name === "unrelated") {
    const file = name === "runtime" ? "request.blood" : "request_tests.blood";
    yield* fs.writeFileString(`${root}/http-serialization/src/${file}`, "\n// fixture edit\n", {
      flag: "a",
    });
  }
});

type Product = Effect.Success<ReturnType<typeof assemble>>;
const compare = Effect.fn("antfly.compare")(function* (
  row: Case,
  candidate: Product,
  reference: Product,
) {
  const expected = contentsId(yield* inspect(reference.root));
  const actual = contentsId(yield* inspect(candidate.root));
  yield* requireSdk(actual === expected, `${row.change}: clean result mismatch`);
  const { provenance, endpoints } = candidate;
  yield* requireSdk(
    endpoints.length === 1 && endpoints[0]?.path === row.route,
    `${row.change}: incorrect operation`,
  );
  yield* requireSdk(
    provenance.validators === row.validators,
    `${row.change}: incorrect validator selection`,
  );
  return { change: row.change, actual, expected, provenance };
});

const exercise = Effect.fn("antfly.exercise")(function* (input: Inputs, row: Case) {
  yield* edit(input.runtime, row.change);
  const text = document(row.route, row.title, row.validators ? overlap : simple);
  const source = { url: "fixture:contract", bytes: new TextEncoder().encode(text) };
  const candidate = yield* assemble(input, source);
  const comparison = yield* direct(input.generator.path, source.bytes, candidate.root);
  const report = yield* compare(row, candidate, yield* assemble(input, source));
  return { ...report, comparison };
}, Effect.scoped);

const copy = Effect.fn("antfly.copy")(function* (from: string, to: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(to);
  yield* fs.copy(`${from}/package.blood`, `${to}/package.blood`);
  yield* fs.copy(`${from}/src`, `${to}/src`);
});

const fixture = Effect.fn("antfly.fixture")(function* (workspace: string) {
  const fs = yield* FileSystem.FileSystem;
  const temp = yield* fs.makeTempDirectoryScoped({ prefix: "antfly-runtime-" });
  const runtime = `${temp}/packages`;
  yield* fs.makeDirectory(runtime);
  for (const { source } of yield* runtimePackages(workspace, true)) {
    if (source.kind === "workspace") {
      yield* copy(`${workspace}/${source.path}`, `${temp}/${source.path}`);
    }
  }
  return runtime;
});

export const mutations = Effect.fn("antfly.mutations")(function* (inputs: Inputs) {
  const runtime = yield* fixture(inputs.workspace);
  const results: Effect.Success<ReturnType<typeof exercise>>[] = [];
  for (const row of changes) {
    results.push(yield* exercise({ ...inputs, runtime }, row));
  }
  return results;
});
