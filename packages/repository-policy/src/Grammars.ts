/**
 * Project locked grammar sources into the formats the editors read.
 */
import { Data, Effect, FileSystem, Path, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

class GrammarError extends Data.TaggedError("GrammarError")<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const manifest = "packages/repository-policy/package.json";
const dependency = "tree-sitter-blood";
const repository = Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/u));
const commit = Schema.String.check(Schema.isPattern(/^[a-f0-9]{40}$/u));
const github = Schema.TemplateLiteralParser(["github:", repository, "#", commit]);
const metadata = Schema.Struct({ devDependencies: Schema.Struct({ [dependency]: github }) });
const decode = Schema.decodeEffect(Schema.fromJsonString(metadata));

export const projections = Effect.fn("grammar.projections")(function* (json: string) {
  const [, repo, , revision] = (yield* decode(json)).devDependencies[dependency];
  const rev = `rev = "${revision}"`;
  return [
    {
      file: "packages/zed-blood/extension.toml",
      section: "[grammars.blood]",
      fields: [`repository = "https://github.com/${repo}"`, rev],
    },
    {
      file: "packages/neovim/files/nvim/rocks.toml",
      section: `[plugins.${dependency}]`,
      fields: [`git = "${repo}"`, rev, 'build = "tree-sitter build --output parser/blood.so ."'],
    },
  ];
});

type Projection = Effect.Success<ReturnType<typeof projections>>[number];
const end = "# End generated grammar.";
export const project = (
  text: string,
  { section, fields, file }: Projection,
): Effect.Effect<string, GrammarError> => {
  const [before, after, repeated] = text.split(`\n${section}\n`);
  const [generated, rest, duplicate] = after?.split(`\n${end}`) ?? [];
  if (
    repeated !== undefined ||
    duplicate !== undefined ||
    rest === undefined ||
    generated?.includes("\n[") === true
  ) {
    return Effect.fail(new GrammarError({ message: `Expected one bounded ${section} in ${file}` }));
  }
  return Effect.succeed([before, section, ...fields, end].join("\n") + rest);
};

const update = Effect.fn("grammar.update")(function* (
  file: string,
  expected: string,
  write: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  if ((yield* fs.exists(file)) && (yield* fs.readFileString(file)) === expected) {
    return;
  }
  if (!write) {
    yield* new GrammarError({
      message: `Stale ${file}. Run mise run repository-policy:grammars -- --write`,
    });
  }
  yield* fs.writeFileString(file, expected);
});

const editor = "packages/zed-blood/languages/blood";
const isQuery = (name: string) => name.endsWith(".scm");
const queryFiles = Effect.fn("grammar.files")(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = (yield* fs.readDirectory(directory)).filter((name) => isQuery(name));
  const stale = (yield* fs.readDirectory(editor)).filter(
    (name) => isQuery(name) && !files.includes(name),
  );
  if (stale.length > 0 || files.length === 0) {
    return yield* new GrammarError({
      message: `Check obsolete grammar queries in ${editor}: ${stale.join(", ")}`,
    });
  }
  return files;
});
const queries = Effect.fn("grammar.queries")(function* (source: string, write: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temp = yield* fs.makeTempDirectoryScoped();
  const directory = path.join(temp, "blood");
  yield* fs.copy(path.join(source, "queries"), directory);
  const files = yield* queryFiles(directory);
  yield* Run.text(ChildProcess.make("ts_query_ls", ["format", directory]));
  yield* Effect.forEach(files, (name) =>
    fs
      .readFileString(path.join(directory, name))
      .pipe(Effect.flatMap((text) => update(path.join(editor, name), text, write))),
  );
});

export const grammars = Effect.fn("grammar.sync")(function* ({
  write,
}: {
  readonly write: boolean;
}) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const items = yield* projections(yield* fs.readFileString(manifest));
  const installed = yield* Effect.tryPromise({
    // oxlint-disable-next-line typescript/promise-function-async -- Bun resolves package imports asynchronously.
    try: () => Bun.resolve(`${dependency}/package.json`, path.resolve(manifest)),
    catch: (cause) =>
      new GrammarError({ message: "Install the locked grammar with mise deps", cause }),
  });
  for (const item of items) {
    const expected = yield* project(yield* fs.readFileString(item.file), item);
    yield* update(item.file, expected, write);
  }
  yield* queries(path.dirname(installed), write);
}, Effect.scoped);
