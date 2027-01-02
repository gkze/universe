/**
 * Materialize the exact local Blood sources in a fresh, private workspace.
 * Native resolution projects package.lock onto that workspace offline.
 */
import { Effect, FileSystem, Schema } from "effect";
import { InvalidGraph, digest, filePath, sorted, tool } from "#Native";
import { closure, stageDependencies } from "#Closure";
import { ChildProcess } from "effect/process";
import type { Package } from "#Closure";
import { Run } from "effected/commands/Run";

const generatorName = "openapiblood";

const files = Effect.fn("generator.files")(function* (workspace: string, member: Package) {
  const fs = yield* FileSystem.FileSystem;
  const directory = member.source.path;
  const src = yield* Schema.decodeUnknownEffect(filePath)(member.src);
  const prefix = `${directory}/${src}`;
  const entries = yield* fs.readDirectory(`${workspace}/${prefix}`, { recursive: true });
  const paths = entries
    .filter((path) => path.endsWith(".blood"))
    .map((path) => `${prefix}/${path}`);
  return [`${directory}/package.blood`, ...paths];
});

const capture = Effect.fn("generator.capture")(function* (
  workspace: string,
  records: readonly Package[],
) {
  const fs = yield* FileSystem.FileSystem;
  const local = records.filter((item) => item.source.kind === "workspace");
  const packages = sorted(local.map((item) => item.source.path));
  const list = yield* Effect.forEach(local, (item) => files(workspace, item));
  const names = sorted(list.flat());
  const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "generator-inputs-" });
  const hashes = yield* Effect.forEach(names, (name) =>
    Effect.gen(function* () {
      const file = `${workspace}/${name}`;
      if ((yield* fs.lstat(file)).type !== "File" || (yield* fs.realPath(file)) !== file)
        return yield* new InvalidGraph({ message: `Unsafe Blood source: ${name}` });

      const bytes = yield* fs.readFile(file);
      yield* fs.makeDirectory(`${cwd}/${name.slice(0, name.lastIndexOf("/"))}`, {
        recursive: true,
      });
      yield* fs.writeFile(`${cwd}/${name}`, bytes, { flag: "wx" });
      return [name, digest(bytes)] as const;
    }),
  );
  const declaration = `Workspace { members: ${JSON.stringify(packages)} }\n`;
  yield* fs.writeFileString(`${cwd}/workspace.blood`, declaration, { flag: "wx" });
  return { cwd, hashes: Object.fromEntries(hashes) };
});

/** Keep the actual lock and workspace identities visible on both sides of
 * the independent comparison. These two files alone do not identify a build. */
export const manifests = Effect.fn("generator.manifests")(function* (cwd: string) {
  const fs = yield* FileSystem.FileSystem;
  return {
    "workspace.blood": digest(yield* fs.readFile(`${cwd}/workspace.blood`)),
    "package.lock": digest(yield* fs.readFile(`${cwd}/package.lock`)),
  };
});

const build = (entry: string) => ["build", entry, "--release", "--frozen"];
type Blood = Effect.Success<ReturnType<typeof tool>>;

/** Blood's --frozen builds need an accepted head for the whole checkout.
 * Checking only a symbol leaves a different head, even for the same entry. */
export const accept = Effect.fn("generator.accept")(function* (
  cwd: string,
  run: Blood["run"],
  database: readonly string[] = [],
) {
  const fs = yield* FileSystem.FileSystem;
  const lock = `${cwd}/package.lock`;
  const before = digest(yield* fs.readFile(lock));
  yield* run(cwd, ["check", ...database]);
  if (digest(yield* fs.readFile(lock)) !== before)
    yield* new InvalidGraph({ message: "Blood check modified the verified generator lock" });
});

const context = Effect.fn("generator.context")(function* (
  directories: { readonly cwd: string; readonly cacheDir: string },
  entry: string,
  recipe: string,
) {
  const { cwd, cacheDir } = directories;
  const fs = yield* FileSystem.FileSystem;
  const { run, env } = yield* tool({ BLOOD_CACHE_DIR: cacheDir });
  const probe = (command: string, args: readonly string[]) =>
    Run.text(ChildProcess.make(command, args, { cwd, env, extendEnv: false, stdin: "ignore" }));
  const versions = yield* Effect.all(
    {
      blood: run(cwd, ["--version"]),
      clang: probe("clang", ["--version"]),
      sdk: probe("xcrun", ["--show-sdk-build-version"]),
      code: fs.readFile(recipe).pipe(Effect.map(digest)),
    },
    { concurrency: "unbounded" },
  );
  const args = build(entry);
  return {
    context: digest(JSON.stringify([versions, env, args, process.platform, process.arch])),
    compile: (output: string) =>
      accept(cwd, run).pipe(Effect.andThen(run(cwd, [...args, "-o", output]))),
  };
});

export const prepare = Effect.fn("generator.prepare")(function* (
  workspace: string,
  recipe: string,
) {
  const records = yield* closure(workspace, [generatorName]);
  const [generator] = records;
  if (generator?.entry === undefined || generator.source.kind !== "workspace")
    return yield* new InvalidGraph({ message: "Missing compiler entry in generator manifest" });

  const fs = yield* FileSystem.FileSystem;
  const { cwd, hashes } = yield* capture(workspace, records);
  const cacheDir = yield* fs.makeTempDirectoryScoped({ prefix: "generator-cache-" });
  yield* stageDependencies(workspace, { destination: cwd, cacheDir }, records);
  const settings = yield* manifests(cwd);
  return {
    id: {
      kind: "blood-package",
      project: `${generator.source.path}/package.blood`,
      name: generator.source.path,
    },
    version: generator.version,
    records,
    settings,
    inputs: { ...hashes, ...settings },
    ...(yield* context({ cwd, cacheDir }, generator.entry, recipe)),
  };
});
