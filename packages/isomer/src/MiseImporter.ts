/**
 * Extract upstream resolution hints from mise.lock, build isolated mise
 * environments and relocate staged Conda and PyPI trees to final prefixes
 * without root privileges. Hint checksums are advisory inputs; verification
 * and sealing stay in the lock and root helper layers.
 */
// oxlint-disable eslint/max-lines, eslint/max-statements, eslint/no-continue, eslint/no-magic-numbers -- Binary and venv relocation scans byte strings, magic headers and POSIX permission masks in one provisioning seam.
import { Data, Effect, FileSystem, Option, Path, Schema } from "effect";
import { Digest, compareCodeUnits } from "#Digest";
import { PrefixId, ResolutionTarget, Slot } from "#Lock";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";

export type MiseImporterFailureReason =
  | "InvalidLock"
  | "InvalidPaths"
  | "InvalidPath"
  | "InvalidPrefix"
  | "InvalidVenv"
  | "PlaceholderTooLong"
  | "CommandFailed"
  | "IOFailure";

export class MiseImporterError extends Data.TaggedError("MiseImporterError")<{
  readonly reason: MiseImporterFailureReason;
  readonly detail: string;
}> {}

const fail = (reason: MiseImporterFailureReason, detail: string) =>
  Effect.fail(new MiseImporterError({ reason, detail }));
const io = (cause: unknown) =>
  new MiseImporterError({ reason: "IOFailure", detail: String(cause) });
const guard = <Value, Failure, Requirements>(
  effect: Effect.Effect<Value, Failure, Requirements>,
): Effect.Effect<Value, MiseImporterError, Requirements> => effect.pipe(Effect.mapError(io));

export const UvLockHint = Schema.Struct({
  path: Schema.String,
  digest: Schema.String,
});
export type UvLockHint = typeof UvLockHint.Type;

export const CondaDependencyHint = Schema.Struct({
  package: Schema.String,
  url: Schema.String,
  checksum: Schema.String,
});
export type CondaDependencyHint = typeof CondaDependencyHint.Type;

export const MiseResolutionHint = Schema.Struct({
  tool: Schema.String,
  version: Schema.String,
  platform: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  checksum: Schema.optionalKey(Schema.String),
  backend: Schema.optionalKey(Schema.String),
  uv: Schema.optionalKey(UvLockHint),
  condaDependencies: Schema.optionalKey(Schema.Array(CondaDependencyHint)),
});
export type MiseResolutionHint = typeof MiseResolutionHint.Type;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const platformPrefix = "platforms.";
const platformRows = (entry: Record<string, unknown>): readonly (readonly [string, unknown])[] =>
  Object.entries(entry).flatMap(([key, value]) => {
    if (key.startsWith(platformPrefix)) return [[key.slice(platformPrefix.length), value] as const];
    if (key === "platforms" && isRecord(value))
      return Object.entries(value).map(([platform, record]) => [platform, record] as const);
    return [];
  });

const compareHints = (left: MiseResolutionHint, right: MiseResolutionHint): number => {
  const tool = compareCodeUnits(left.tool, right.tool);
  if (tool !== 0) return tool;
  const platform = compareCodeUnits(left.platform ?? "", right.platform ?? "");
  if (platform !== 0) return platform;
  const version = compareCodeUnits(left.version, right.version);
  if (version !== 0) return version;
  return compareCodeUnits(left.url ?? left.uv?.path ?? "", right.url ?? right.uv?.path ?? "");
};

const entriesOf = (raw: unknown): readonly unknown[] => {
  if (!Array.isArray(raw)) return [raw];
  return raw.map((entry: unknown) => entry);
};

type CondaPackageIndex = ReadonlyMap<string, ReadonlyMap<string, CondaDependencyHint>>;

const parseCondaPackages = (raw: unknown): Effect.Effect<CondaPackageIndex, MiseImporterError> => {
  if (raw === undefined) return Effect.succeed(new Map());
  if (!isRecord(raw)) return fail("InvalidLock", "mise.lock conda-packages must be a table");
  const platforms = Object.entries(raw).map(([platform, packages]) => {
    if (!isRecord(packages))
      return fail("InvalidLock", `mise.lock conda-packages ${platform} must be a table`);
    const entries = Object.entries(packages).map(([name, record]) => {
      if (!isRecord(record))
        return fail("InvalidLock", `mise.lock conda-packages ${platform}.${name} must be a table`);
      const { url, checksum } = record;
      if (typeof url !== "string" || typeof checksum !== "string")
        return fail(
          "InvalidLock",
          `mise.lock conda-packages ${platform}.${name} needs string url and checksum`,
        );
      return Effect.succeed([name, { package: name, url, checksum }] as const);
    });
    return Effect.all(entries).pipe(Effect.map((rows) => [platform, new Map(rows)] as const));
  });
  return Effect.all(platforms).pipe(Effect.map((rows) => new Map(rows)));
};

type CondaDependencyScope = {
  readonly tool: string;
  readonly platform: string;
  readonly record: Record<string, unknown>;
  readonly packages: CondaPackageIndex;
};

const parseCondaDependencies = ({
  tool,
  platform,
  record,
  packages,
}: CondaDependencyScope): Effect.Effect<
  Option.Option<readonly CondaDependencyHint[]>,
  MiseImporterError
> => {
  if (!("conda_deps" in record)) return Effect.succeed(Option.none());
  const raw = record["conda_deps"];
  if (!Array.isArray(raw))
    return fail(
      "InvalidLock",
      `mise.lock tool ${tool} platform ${platform} conda_deps must be an array of strings`,
    );
  const names = raw.filter((value): value is string => typeof value === "string");
  if (names.length !== raw.length)
    return fail(
      "InvalidLock",
      `mise.lock tool ${tool} platform ${platform} conda_deps must be an array of strings`,
    );
  const platformPackages = packages.get(platform);
  const resolved = names.map((name) => {
    const dependency = platformPackages?.get(name);
    return dependency === undefined
      ? fail(
          "InvalidLock",
          `mise.lock tool ${tool} platform ${platform} references missing conda package ${name}`,
        )
      : Effect.succeed(dependency);
  });
  return Effect.all(resolved).pipe(
    Effect.map((entries) =>
      Option.some(entries.toSorted((left, right) => compareCodeUnits(left.package, right.package))),
    ),
  );
};

const parseBackend = (
  tool: string,
  entry: Record<string, unknown>,
): Effect.Effect<Option.Option<string>, MiseImporterError> => {
  if (!("backend" in entry)) return Effect.succeed(Option.none());
  const { backend } = entry;
  return typeof backend === "string"
    ? Effect.succeed(Option.some(backend))
    : fail("InvalidLock", `mise.lock tool ${tool} backend must be a string`);
};

type UvHintInput = {
  readonly tool: string;
  readonly version: string;
  readonly backend: Option.Option<string>;
  readonly entry: Record<string, unknown>;
};

const parseUvHints = ({
  tool,
  version,
  backend,
  entry,
}: UvHintInput): Effect.Effect<readonly MiseResolutionHint[], MiseImporterError> => {
  if (!("uv" in entry)) return Effect.succeed([]);
  const raw = entry["uv"];
  if (!isRecord(raw)) return fail("InvalidLock", `mise.lock tool ${tool} uv must be a table`);
  const { path: uvPath, digest } = raw;
  if (typeof uvPath !== "string" || typeof digest !== "string")
    return fail("InvalidLock", `mise.lock tool ${tool} uv needs string path and digest`);
  const uv: UvLockHint = { path: uvPath, digest };
  const hint: MiseResolutionHint = Option.isSome(backend)
    ? { tool, version, backend: backend.value, uv }
    : { tool, version, uv };
  return Effect.succeed([hint]);
};

type PlatformHintInput = {
  readonly tool: string;
  readonly version: string;
  readonly backend: Option.Option<string>;
  readonly platform: string;
  readonly record: unknown;
  readonly packages: CondaPackageIndex;
};

const parsePlatformHint = ({
  tool,
  version,
  backend,
  platform,
  record,
  packages,
}: PlatformHintInput): Effect.Effect<readonly MiseResolutionHint[], MiseImporterError> => {
  if (!isRecord(record))
    return fail("InvalidLock", `mise.lock tool ${tool} platform ${platform} must be a table`);
  return parseCondaDependencies({ tool, platform, record, packages }).pipe(
    Effect.flatMap((condaDependencies) => {
      const { url, checksum } = record;
      if (typeof url !== "string" || typeof checksum !== "string") return Effect.succeed([]);
      const base = { tool, version, platform, url, checksum };
      const withBackend = Option.isSome(backend) ? { ...base, backend: backend.value } : base;
      const hint: MiseResolutionHint = Option.isSome(condaDependencies)
        ? { ...withBackend, condaDependencies: condaDependencies.value }
        : withBackend;
      return Effect.succeed([hint]);
    }),
  );
};

const parseToolEntry = (
  tool: string,
  entry: Record<string, unknown>,
  packages: CondaPackageIndex,
): Effect.Effect<readonly MiseResolutionHint[], MiseImporterError> =>
  Effect.gen(function* () {
    const { version } = entry;
    if (typeof version !== "string")
      return yield* fail("InvalidLock", `mise.lock tool ${tool} needs a string version`);
    const backend = yield* parseBackend(tool, entry);
    const platformHints = yield* Effect.all(
      platformRows(entry).map(([platform, record]) =>
        parsePlatformHint({ tool, version, backend, platform, record, packages }),
      ),
    );
    const uvHints = yield* parseUvHints({ tool, version, backend, entry });
    return [...platformHints.flat(), ...uvHints];
  });

const parseTool = (
  tool: string,
  raw: unknown,
  packages: CondaPackageIndex,
): Effect.Effect<readonly MiseResolutionHint[], MiseImporterError> => {
  const effects = entriesOf(raw).map((entry) =>
    isRecord(entry)
      ? parseToolEntry(tool, entry, packages)
      : fail("InvalidLock", `mise.lock tool ${tool} must be a table`),
  );
  return Effect.all(effects).pipe(Effect.map((parts) => parts.flat()));
};

export const parseMiseLock = (
  source: string,
): Effect.Effect<readonly MiseResolutionHint[], MiseImporterError> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      try: () => Bun.TOML.parse(source),
      catch: (cause) => new MiseImporterError({ reason: "InvalidLock", detail: String(cause) }),
    });
    if (!isRecord(parsed)) return yield* fail("InvalidLock", "mise.lock root must be a table");
    const packages = yield* parseCondaPackages(parsed["conda-packages"]);
    const { tools } = parsed;
    if (tools === undefined) return [];
    if (!isRecord(tools)) return yield* fail("InvalidLock", "mise.lock tools must be a table");
    const groups = yield* Effect.all(
      Object.entries(tools).map(([tool, raw]) => parseTool(tool, raw, packages)),
    );
    return groups.flat().toSorted(compareHints);
  });

export type IsolatedMiseEnv = {
  readonly MISE_DATA_DIR: string;
  readonly MISE_CACHE_DIR: string;
  readonly MISE_CONFIG_DIR: string;
  readonly MISE_STATE_DIR: string;
};

const trimTrailingSeparators = (directory: string): string => {
  const trimmed = directory.replace(/\/+$/u, "");
  return trimmed === "" ? "/" : trimmed;
};
const joinUnder = (root: string, name: string): string =>
  root === "/" ? `/${name}` : `${root}/${name}`;

export const buildIsolatedMiseEnv = (stagingDir: string): IsolatedMiseEnv => {
  const root = trimTrailingSeparators(stagingDir);
  return {
    MISE_DATA_DIR: joinUnder(root, "data"),
    MISE_CACHE_DIR: joinUnder(root, "cache"),
    MISE_CONFIG_DIR: joinUnder(root, "config"),
    MISE_STATE_DIR: joinUnder(root, "state"),
  };
};

const CondaPath = Schema.Struct({
  _path: Schema.String,
  prefix_placeholder: Schema.optionalKey(Schema.String),
  file_mode: Schema.optionalKey(Schema.Literals(["text", "binary"])),
});
const CondaPaths = Schema.Struct({ paths: Schema.Array(CondaPath) });
const decodeCondaPaths = Schema.decodeUnknownEffect(Schema.fromJsonString(CondaPaths), {
  onExcessProperty: "ignore",
});
type CondaPathEntry = typeof CondaPath.Type;

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const notFound = -1;
const relativePathSegments = (relative: string): boolean => {
  if (relative.length === 0 || relative.includes("\0") || relative.includes("\\")) return false;
  if (relative.startsWith("/")) return false;
  return relative
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");
};
const validPrefix = (prefix: string): boolean => prefix.length > 0 && !prefix.includes("\0");
const isConfined = (path: Path.Path, root: string, candidate: string): boolean => {
  const relative = path.relative(root, candidate);
  if (relative === "") return true;
  if (relative.startsWith("/") || path.isAbsolute(relative)) return false;
  return relative.split(path.sep)[0] !== "..";
};

const matchAt = (data: Uint8Array, index: number, search: Uint8Array): boolean => {
  for (let offset = 0; offset < search.length; offset += 1) {
    const actual = data[index + offset];
    const expected = search[offset];
    if (actual === undefined || expected === undefined || actual !== expected) return false;
  }
  return true;
};

const concatenate = (chunks: readonly Uint8Array[]): Uint8Array => {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
};

type ByteReplacement = { readonly bytes: Uint8Array; readonly changed: boolean };

const replaceBytes = (
  data: Uint8Array,
  search: Uint8Array,
  replacement: Uint8Array,
): ByteReplacement => {
  if (search.length === 0) return { bytes: data, changed: false };
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  let segmentStart = 0;
  let changed = false;
  while (cursor + search.length <= data.length) {
    if (!matchAt(data, cursor, search)) {
      cursor += 1;
      continue;
    }
    if (cursor > segmentStart) chunks.push(data.subarray(segmentStart, cursor));
    chunks.push(replacement);
    cursor += search.length;
    segmentStart = cursor;
    changed = true;
  }
  if (!changed) return { bytes: data, changed: false };
  if (segmentStart < data.length) chunks.push(data.subarray(segmentStart));
  return { bytes: concatenate(chunks), changed: true };
};

type BinaryRelocation =
  | { readonly _tag: "TooLong"; readonly placeholderLength: number; readonly prefixLength: number }
  | { readonly _tag: "UnterminatedPlaceholder"; readonly offset: number }
  | { readonly _tag: "Replaced"; readonly bytes: Uint8Array; readonly changed: boolean };

const findNul = (data: Uint8Array, from: number): number => {
  for (let index = from; index < data.length; index += 1) if (data[index] === 0) return index;
  return notFound;
};

// Conda binary relocation rewrites a placeholder inside a complete NUL-terminated
// C string, keeps any suffix, and moves NUL padding behind the rewritten string.
const relocateBinaryBytes = (
  data: Uint8Array,
  placeholder: string,
  finalPrefix: string,
): BinaryRelocation => {
  const search = encoder.encode(placeholder);
  const replacement = encoder.encode(finalPrefix);
  if (replacement.length > search.length)
    return {
      _tag: "TooLong",
      placeholderLength: search.length,
      prefixLength: replacement.length,
    };
  if (search.length === 0) return { _tag: "Replaced", bytes: data, changed: false };
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  let segmentStart = 0;
  let changed = false;
  while (cursor + search.length <= data.length) {
    if (!matchAt(data, cursor, search)) {
      cursor += 1;
      continue;
    }
    const terminator = findNul(data, cursor + search.length);
    if (terminator === notFound) return { _tag: "UnterminatedPlaceholder", offset: cursor };
    if (cursor > segmentStart) chunks.push(data.subarray(segmentStart, cursor));
    const cString = data.subarray(cursor, terminator);
    const rewritten = replaceBytes(cString, search, replacement).bytes;
    const totalLength = terminator - cursor + 1;
    const segment = new Uint8Array(totalLength);
    segment.set(rewritten, 0);
    chunks.push(segment);
    cursor = terminator + 1;
    segmentStart = cursor;
    changed = true;
  }
  if (!changed) return { _tag: "Replaced", bytes: data, changed: false };
  if (segmentStart < data.length) chunks.push(data.subarray(segmentStart));
  return { _tag: "Replaced", bytes: concatenate(chunks), changed: true };
};

const readCondaPaths = Effect.fn("MiseImporter.readCondaPaths")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const metadata = yield* guard(fs.readFileString(path.join(root, "info", "paths.json")));
  const decoded = yield* decodeCondaPaths(metadata).pipe(
    Effect.mapError(
      (cause) => new MiseImporterError({ reason: "InvalidPaths", detail: String(cause) }),
    ),
  );
  return decoded.paths;
});

const condaRelativePath = (entry: CondaPathEntry): Effect.Effect<string, MiseImporterError> => {
  // oxlint-disable-next-line eslint/no-underscore-dangle -- Conda's paths.json spells the path field _path.
  const relative = entry._path;
  return relativePathSegments(relative)
    ? Effect.succeed(relative)
    : fail("InvalidPath", `Invalid Conda path ${relative}`);
};

const verifyStagedTarget = Effect.fn("MiseImporter.verifyStagedTarget")(function* (
  root: string,
  relative: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const segments = relative.split("/");
  let current = root;
  for (const segment of segments.slice(0, -1)) {
    current = path.join(current, segment);
    const info = yield* guard(fs.lstat(current));
    if (info.type !== "Directory")
      return yield* fail(
        "InvalidPath",
        `Staged path ${relative} traverses symlinked or non-directory component ${path.relative(root, current)}`,
      );
  }
  const file = path.join(root, relative);
  const info = yield* guard(fs.lstat(file));
  if (info.type !== "File")
    return yield* fail(
      "InvalidPath",
      `Staged rewrite target ${relative} must be a regular file, not ${info.type}`,
    );
  const canonical = yield* guard(fs.realPath(file));
  if (!isConfined(path, root, canonical))
    return yield* fail("InvalidPath", `Staged rewrite target ${relative} escapes ${root}`);
  return { file, mode: info.mode };
});

type StagedWrite = {
  readonly root: string;
  readonly file: string;
  readonly bytes: Uint8Array;
  readonly mode: number;
};

const writeStagedFile = Effect.fn("MiseImporter.writeStagedFile")(function* ({
  root,
  file,
  bytes,
  mode,
}: StagedWrite) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = path.join(path.dirname(file), `.isomer-reloc-${crypto.randomUUID()}`);
  if (!isConfined(path, root, temporary)) {
    yield* fail("InvalidPath", "Temporary relocation path escapes staging directory");
    return;
  }
  // oxlint-disable-next-line eslint/no-bitwise -- POSIX permission bits exclude the filetype bits.
  yield* guard(fs.writeFile(temporary, bytes, { mode: mode & 0o777 }));
  yield* guard(fs.rename(temporary, file)).pipe(
    Effect.onError(() => guard(fs.remove(temporary, { force: true })).pipe(Effect.ignore)),
  );
});

type RelocationInput = {
  readonly file: string;
  readonly data: Uint8Array;
  readonly placeholder: string;
  readonly finalPrefix: string;
  readonly mode: number;
};

const relocateTextFile = Effect.fn("MiseImporter.relocateTextFile")(function* (
  root: string,
  { file, data, placeholder, finalPrefix, mode }: RelocationInput,
) {
  const replaced = replaceBytes(data, encoder.encode(placeholder), encoder.encode(finalPrefix));
  if (!replaced.changed) return false;
  yield* writeStagedFile({ root, file, bytes: replaced.bytes, mode });
  return true;
});

const relocateBinaryFile = Effect.fn("MiseImporter.relocateBinaryFile")(function* (
  root: string,
  { file, data, placeholder, finalPrefix, mode }: RelocationInput,
) {
  const binary = relocateBinaryBytes(data, placeholder, finalPrefix);
  if (binary._tag === "TooLong")
    return yield* fail(
      "PlaceholderTooLong",
      `Binary placeholder ${binary.placeholderLength} bytes is shorter than prefix ${binary.prefixLength} bytes`,
    );
  if (binary._tag === "UnterminatedPlaceholder")
    return yield* fail(
      "InvalidPaths",
      `Binary placeholder match at byte offset ${binary.offset} is not NUL-terminated`,
    );
  if (!binary.changed) return false;
  yield* writeStagedFile({ root, file, bytes: binary.bytes, mode });
  return true;
});

const relocateCondaFile = Effect.fn("MiseImporter.relocateCondaFile")(function* (
  root: string,
  input: RelocationInput,
  mode: "text" | "binary",
) {
  if (mode === "text") return yield* relocateTextFile(root, input);
  return yield* relocateBinaryFile(root, input);
});

const relocateCondaEntry = Effect.fn("MiseImporter.relocateCondaEntry")(function* (
  root: string,
  finalPrefix: string,
  entry: CondaPathEntry,
) {
  const relative = yield* condaRelativePath(entry);
  const { prefix_placeholder: placeholder, file_mode: fileMode } = entry;
  if (placeholder === undefined) return [];
  const { file, mode: fileModeOnDisk } = yield* verifyStagedTarget(root, relative);
  const fs = yield* FileSystem.FileSystem;
  const data = yield* guard(fs.readFile(file));
  const input = { file, data, placeholder, finalPrefix, mode: fileModeOnDisk };
  const mode = fileMode ?? "text";
  const modified = yield* relocateCondaFile(root, input, mode);
  return mode === "binary" && modified ? [file] : [];
});

const mapLines = (text: string, transform: (line: string) => string): string => {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  return text
    .split(/\r?\n/gu)
    .map((line) => transform(line))
    .join(newline);
};

const samePathPrefix = (value: string, root: string): boolean =>
  value === root || value.startsWith(`${root}/`);

const startsAtPathBoundary = (previous: string): boolean =>
  previous === "" ||
  previous === "'" ||
  previous === '"' ||
  previous === "!" ||
  previous === "=" ||
  previous === "(" ||
  /\s/u.test(previous);

const endsAtPathBoundary = (next: string): boolean =>
  next === "" ||
  next === "/" ||
  next === "'" ||
  next === '"' ||
  next === ";" ||
  next === ")" ||
  next === ":" ||
  /\s/u.test(next);

const replacePathPrefixes = (text: string, root: string, finalPrefix: string): string => {
  if (root.length === 0) return text;
  const pieces: string[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const match = text.indexOf(root, cursor);
    if (match === notFound) {
      pieces.push(text.slice(cursor));
      break;
    }
    const end = match + root.length;
    const previous = match === 0 ? "" : text.charAt(match - 1);
    const next = end >= text.length ? "" : text.charAt(end);
    if (startsAtPathBoundary(previous) && endsAtPathBoundary(next)) {
      pieces.push(text.slice(cursor, match), finalPrefix);
      cursor = end;
    } else {
      pieces.push(text.slice(cursor, match + 1));
      cursor = match + 1;
    }
  }
  return pieces.join("");
};

const rewriteShebangLine = (line: string, root: string, finalPrefix: string): string => {
  if (!line.startsWith("#!")) return line;
  const body = line.slice("#!".length);
  const leading = /^[ \t]*/u.exec(body)?.[0] ?? "";
  const target = body.slice(leading.length);
  if (!samePathPrefix(target, root)) return line;
  return `#!${leading}${finalPrefix}${target.slice(root.length)}`;
};

const rewriteExecLine = (line: string, root: string, finalPrefix: string): string =>
  line.trimStart().startsWith("'''exec'") ? replacePathPrefixes(line, root, finalPrefix) : line;

const rewriteVirtualEnvLine = (line: string, root: string, finalPrefix: string): string =>
  line.includes("VIRTUAL_ENV") ? replacePathPrefixes(line, root, finalPrefix) : line;

type VenvRewrite = {
  readonly text: string;
  readonly root: string;
  readonly finalPrefix: string;
  readonly activate: boolean;
};

const rewriteVenvText = ({ text, root, finalPrefix, activate }: VenvRewrite): string =>
  mapLines(text, (line) => {
    const shebang = rewriteShebangLine(line, root, finalPrefix);
    const exec = rewriteExecLine(shebang, root, finalPrefix);
    return activate ? rewriteVirtualEnvLine(exec, root, finalPrefix) : exec;
  });

const startsWithBytes = (data: Uint8Array, prefix: readonly number[]): boolean =>
  prefix.every((byte, index) => data[index] === byte);

type MachOMagic = {
  readonly bytes: readonly number[];
  readonly littleEndian: boolean;
  readonly fat: boolean;
  readonly width: 32 | 64;
};

const machOMagics: readonly MachOMagic[] = [
  { bytes: [254, 237, 250, 206], littleEndian: false, fat: false, width: 32 },
  { bytes: [254, 237, 250, 207], littleEndian: false, fat: false, width: 64 },
  { bytes: [206, 250, 237, 254], littleEndian: true, fat: false, width: 32 },
  { bytes: [207, 250, 237, 254], littleEndian: true, fat: false, width: 64 },
  { bytes: [202, 254, 186, 190], littleEndian: false, fat: true, width: 32 },
  { bytes: [190, 186, 254, 202], littleEndian: true, fat: true, width: 32 },
  { bytes: [202, 254, 186, 191], littleEndian: false, fat: true, width: 64 },
  { bytes: [191, 186, 254, 202], littleEndian: true, fat: true, width: 64 },
];
const machOCpuTypes: ReadonlySet<number> = new Set([
  7, 12, 18, 16_777_223, 16_777_228, 16_777_234, 33_554_444,
]);
const machOHeaderSizes: Readonly<Record<32 | 64, number>> = { 32: 28, 64: 32 };
const elfMagic: readonly number[] = [127, 69, 76, 70];
const codesignBinary = "/usr/bin/codesign";

const isBinaryExecutable = (data: Uint8Array): boolean =>
  machOMagics.some((magic) => startsWithBytes(data, magic.bytes)) ||
  startsWithBytes(data, elfMagic) ||
  data.includes(0);

const readUInt32 = (
  data: Uint8Array,
  offset: number,
  littleEndian: boolean,
): number | undefined => {
  const b0 = data[offset];
  const b1 = data[offset + 1];
  const b2 = data[offset + 2];
  const b3 = data[offset + 3];
  if (b0 === undefined || b1 === undefined || b2 === undefined || b3 === undefined)
    return undefined;
  const little = b0 + b1 * 256 + b2 * 65_536 + b3 * 16_777_216;
  const big = b0 * 16_777_216 + b1 * 65_536 + b2 * 256 + b3;
  return littleEndian ? little : big;
};

const isMachOBinary = (data: Uint8Array): boolean => {
  const magic = machOMagics.find((candidate) => startsWithBytes(data, candidate.bytes));
  if (magic === undefined) return false;
  if (magic.fat) {
    const architectures = readUInt32(data, 4, magic.littleEndian);
    const entrySize = magic.width === 64 ? 32 : 20;
    return (
      architectures !== undefined &&
      architectures >= 1 &&
      architectures <= 32 &&
      data.length >= 8 + architectures * entrySize
    );
  }
  if (data.length < machOHeaderSizes[magic.width]) return false;
  const cpuType = readUInt32(data, 4, magic.littleEndian);
  const fileType = readUInt32(data, 12, magic.littleEndian);
  return (
    cpuType !== undefined &&
    fileType !== undefined &&
    machOCpuTypes.has(cpuType) &&
    fileType >= 1 &&
    fileType <= 12
  );
};

export const codesignMachOBinaries = Effect.fn("MiseImporter.codesignMachOBinaries")(function* (
  files: readonly string[],
) {
  if (process.platform !== "darwin") return [];
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const targets = [...new Set(files)].toSorted(compareCodeUnits);
  const signed: string[] = [];
  for (const file of targets) {
    if (!validPrefix(file) || !path.isAbsolute(file))
      return yield* fail("InvalidPath", `codesign target ${file} must be an absolute path`);
    const info = yield* guard(fs.lstat(file));
    if (info.type !== "File")
      return yield* fail("InvalidPath", `codesign target ${file} must be a regular file`);
    const data = yield* guard(fs.readFile(file));
    if (!isMachOBinary(data)) continue;
    const command = ChildProcess.make(codesignBinary, ["--force", "--sign", "-", file], {
      cwd: path.dirname(file),
      env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
      extendEnv: false,
      stdin: "ignore",
    });
    yield* Run.text(command).pipe(
      Effect.asVoid,
      Effect.mapError(
        (cause) =>
          new MiseImporterError({
            reason: "CommandFailed",
            detail: `codesign failed for ${file}: ${String(cause)}`,
          }),
      ),
    );
    signed.push(file);
  }
  return signed;
});

export type RelocateCondaOptions = {
  readonly codesign?: boolean;
};

export const relocateCondaTree = Effect.fn("MiseImporter.relocateCondaTree")(function* (
  stagingDir: string,
  finalPrefix: string,
  options: RelocateCondaOptions = {},
) {
  if (!validPrefix(finalPrefix))
    return yield* fail("InvalidPrefix", "final prefix must be nonempty");
  const fs = yield* FileSystem.FileSystem;
  const root = trimTrailingSeparators(yield* guard(fs.realPath(stagingDir)));
  const paths = yield* readCondaPaths(root);
  const relocated = yield* Effect.forEach(paths, (entry) =>
    relocateCondaEntry(root, finalPrefix, entry),
  );
  const binaries = relocated.flat().toSorted(compareCodeUnits);
  const shouldCodesign = options.codesign ?? process.platform === "darwin";
  if (shouldCodesign && binaries.length > 0) yield* codesignMachOBinaries(binaries);
  return binaries;
});

const validEntryName = (name: string): boolean =>
  name.length > 0 &&
  name !== "." &&
  name !== ".." &&
  !name.includes("/") &&
  !name.includes("\\") &&
  !name.includes("\0");

const venvPathKeys: ReadonlySet<string> = new Set([
  "home",
  "base-prefix",
  "base-exec-prefix",
  "base-executable",
  "executable",
  "command",
]);

const parseVenvConfig = (text: string): ReadonlyMap<string, string> => {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/gu)) {
    const match = /^\s*(?<key>[A-Za-z0-9_.-]+)\s*=\s*(?<value>.*)$/u.exec(line);
    const groups = match?.groups;
    if (groups === undefined) continue;
    const { key, value } = groups;
    if (key === undefined || value === undefined) continue;
    values.set(key, value.trim());
  }
  return values;
};

const pythonPrefixFromHome = (path: Path.Path, home: string): string => {
  const trimmed = trimTrailingSeparators(home);
  return path.basename(trimmed) === "bin" ? trimTrailingSeparators(path.dirname(trimmed)) : trimmed;
};

type VenvRelocation = {
  readonly root: string;
  readonly finalPrefix: string;
  readonly pythonPrefix: string;
  readonly oldPythonPrefix: string;
};

const rewriteVenvPath = (
  value: string,
  { root, finalPrefix, oldPythonPrefix, pythonPrefix }: VenvRelocation,
): string => {
  const withPython =
    oldPythonPrefix.length === 0 || oldPythonPrefix === "/"
      ? value
      : replacePathPrefixes(value, oldPythonPrefix, pythonPrefix);
  return replacePathPrefixes(withPython, root, finalPrefix);
};

const rewriteVenvConfig = (text: string, context: VenvRelocation): string =>
  mapLines(text, (line) => {
    const match = /^(?<indent>\s*)(?<key>[A-Za-z0-9_.-]+)\s*=\s*(?<value>.*?)\s*$/u.exec(line);
    const groups = match?.groups;
    if (groups === undefined) return line;
    const { indent, key, value } = groups;
    if (indent === undefined || key === undefined || value === undefined || !venvPathKeys.has(key))
      return line;
    const trimmed = value.trim();
    if (trimmed.length === 0) return line;
    const rewritten = rewriteVenvPath(trimmed, context);
    return rewritten === trimmed ? line : `${indent}${key} = ${rewritten}`;
  });

type VenvConfigState = {
  readonly file: string;
  readonly text: string;
  readonly mode: number;
  readonly home: string;
};

const readVenvConfig = Effect.fn("MiseImporter.readVenvConfig")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = path.join(root, "pyvenv.cfg");
  const info = yield* guard(fs.lstat(config));
  if (info.type !== "File") return yield* fail("InvalidVenv", "pyvenv.cfg must be a regular file");
  const canonical = yield* guard(fs.realPath(config));
  if (!isConfined(path, root, canonical))
    return yield* fail("InvalidVenv", "pyvenv.cfg escapes staging directory");
  const text = yield* guard(fs.readFileString(config));
  const home = parseVenvConfig(text).get("home");
  if (home === undefined || home.length === 0)
    return yield* fail("InvalidVenv", "pyvenv.cfg has no home assignment");
  const state: VenvConfigState = { file: config, text, mode: info.mode, home };
  return state;
});

const rewriteSymlink = Effect.fn("MiseImporter.rewriteSymlink")(function* (
  root: string,
  file: string,
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const temporary = path.join(path.dirname(file), `.isomer-reloc-${crypto.randomUUID()}`);
  if (!isConfined(path, root, temporary)) {
    yield* fail("InvalidPath", "Temporary relocation path escapes staging directory");
    return;
  }
  yield* guard(fs.symlink(target, temporary));
  yield* guard(fs.rename(temporary, file)).pipe(
    Effect.onError(() => guard(fs.remove(temporary, { force: true })).pipe(Effect.ignore)),
  );
});

type VenvSymlinkContext = VenvRelocation & {
  readonly binDir: string;
  readonly file: string;
  readonly name: string;
};

const relocateVenvSymlink = Effect.fn("MiseImporter.relocateVenvSymlink")(function* ({
  root,
  finalPrefix,
  pythonPrefix,
  oldPythonPrefix,
  binDir,
  file,
  name,
}: VenvSymlinkContext) {
  if (!name.startsWith("python")) return [];
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rawTarget = yield* guard(fs.readLink(file));
  if (rawTarget.length === 0 || rawTarget.includes("\0"))
    return yield* fail("InvalidVenv", `Venv symlink ${name} has an invalid target`);
  if (!path.isAbsolute(rawTarget)) {
    const resolved = path.resolve(binDir, rawTarget);
    if (!isConfined(path, root, resolved))
      return yield* fail("InvalidVenv", `Venv symlink ${name} escapes staging directory`);
    return [];
  }
  const target = path.resolve(rawTarget);
  let rewritten = target;
  if (samePathPrefix(target, root)) {
    const suffix = target.length === root.length ? "" : target.slice(root.length);
    rewritten = `${finalPrefix}${suffix}`;
  } else if (
    oldPythonPrefix.length > 0 &&
    oldPythonPrefix !== "/" &&
    samePathPrefix(target, oldPythonPrefix)
  ) {
    const suffix =
      target.length === oldPythonPrefix.length ? "" : target.slice(oldPythonPrefix.length);
    rewritten = `${pythonPrefix}${suffix}`;
  } else if (samePathPrefix(target, pythonPrefix) || samePathPrefix(target, finalPrefix))
    rewritten = target;
  else
    return yield* fail("InvalidVenv", `Venv symlink ${name} escapes staging directory: ${target}`);
  if (rewritten === target) return [];
  yield* rewriteSymlink(root, file, rewritten);
  return [file];
});

const relocateVenvEntry = Effect.fn("MiseImporter.relocateVenvEntry")(function* (
  context: VenvRelocation,
  name: string,
) {
  if (!validEntryName(name)) return [];
  const { root, finalPrefix } = context;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const binDir = path.join(root, "bin");
  const file = path.join(binDir, name);
  const info = yield* guard(fs.lstat(file));
  if (info.type === "SymbolicLink")
    return yield* relocateVenvSymlink({ ...context, binDir, file, name });
  if (info.type !== "File") return [];
  const canonical = yield* guard(fs.realPath(file));
  if (!isConfined(path, root, canonical))
    return yield* fail("InvalidVenv", `Venv script ${name} escapes staging directory`);
  const data = yield* guard(fs.readFile(file));
  if (isBinaryExecutable(data)) return [];
  const original = decoder.decode(data);
  const rewritten = rewriteVenvText({
    text: original,
    root,
    finalPrefix,
    activate: name.startsWith("activate"),
  });
  if (rewritten === original) return [];
  yield* writeStagedFile({ root, file, bytes: encoder.encode(rewritten), mode: info.mode });
  return [file];
});

const relocateVenvConfig = Effect.fn("MiseImporter.relocateVenvConfig")(function* (
  context: VenvRelocation,
  config: VenvConfigState,
) {
  const rewritten = rewriteVenvConfig(config.text, context);
  if (rewritten === config.text) return [];
  yield* writeStagedFile({
    root: context.root,
    file: config.file,
    bytes: encoder.encode(rewritten),
    mode: config.mode,
  });
  return [config.file];
});

export const relocatePypiVenv = Effect.fn("MiseImporter.relocatePypiVenv")(function* (
  stagingDir: string,
  finalPrefix: string,
  pythonPrefix: string,
) {
  if (!validPrefix(finalPrefix) || !validPrefix(pythonPrefix))
    return yield* fail("InvalidPrefix", "venv prefixes must be nonempty");
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = trimTrailingSeparators(yield* guard(fs.realPath(stagingDir)));
  const final = trimTrailingSeparators(finalPrefix);
  const python = trimTrailingSeparators(pythonPrefix);
  const binDir = path.join(root, "bin");
  const binInfo = yield* guard(fs.lstat(binDir));
  if (binInfo.type !== "Directory")
    return yield* fail("InvalidVenv", "venv bin must be a real directory");
  const canonicalBin = yield* guard(fs.realPath(binDir));
  if (!isConfined(path, root, canonicalBin))
    return yield* fail("InvalidVenv", "venv bin escapes staging directory");
  const config = yield* readVenvConfig(root);
  const oldPythonPrefix = pythonPrefixFromHome(path, config.home);
  const context: VenvRelocation = {
    root,
    finalPrefix: final,
    pythonPrefix: python,
    oldPythonPrefix,
  };
  const names = yield* guard(fs.readDirectory(binDir));
  const entries = yield* Effect.forEach(names.toSorted(compareCodeUnits), (name) =>
    relocateVenvEntry(context, name),
  );
  const configFiles = yield* relocateVenvConfig(context, config);
  return [...entries.flat(), ...configFiles].toSorted(compareCodeUnits);
});

export type IsolatedMiseRun = {
  readonly miseBinary: string;
  readonly stagingDir: string;
  readonly args: readonly string[];
};

const isolatedMisePath = (): string => {
  // oxlint-disable-next-line node/no-process-env -- Scrubbing forwards only the allowlisted host PATH to the staging child.
  const value = process.env["PATH"];
  return value === undefined || value.length === 0 ? "/usr/bin:/bin" : value;
};

const isolatedMiseTmpDir = (): string => {
  // oxlint-disable-next-line node/no-process-env -- Scrubbing forwards only the allowlisted host TMPDIR to the staging child.
  const value = process.env["TMPDIR"];
  return value === undefined || value.length === 0 ? "/tmp" : value;
};

export const runIsolatedMise = Effect.fn("MiseImporter.runIsolatedMise")(function* ({
  miseBinary,
  stagingDir,
  args,
}: IsolatedMiseRun) {
  if (typeof process.getuid === "function" && process.getuid() === 0)
    return yield* fail("CommandFailed", "mise must never run as root");
  const path = yield* Path.Path;
  if (!path.isAbsolute(miseBinary) || !validPrefix(miseBinary))
    return yield* fail("InvalidPath", `mise binary ${miseBinary} must be an absolute path`);
  const fs = yield* FileSystem.FileSystem;
  const env = buildIsolatedMiseEnv(stagingDir);
  for (const dir of Object.values(env)) yield* guard(fs.makeDirectory(dir, { recursive: true }));
  const command = ChildProcess.make(miseBinary, [...args], {
    cwd: stagingDir,
    env: {
      PATH: isolatedMisePath(),
      HOME: stagingDir,
      TMPDIR: isolatedMiseTmpDir(),
      ...env,
      MISE_YES: "1",
    },
    extendEnv: false,
    stdin: "ignore",
  });
  return yield* Run.text(command).pipe(
    Effect.mapError(
      (cause) => new MiseImporterError({ reason: "CommandFailed", detail: String(cause) }),
    ),
  );
});

export const ExportDescriptor = Schema.Struct({
  slot: Slot,
  target: ResolutionTarget,
  fetch_digest: Digest,
  tree_digest: Digest,
  prefix_id: PrefixId,
  requires: Schema.Array(Slot),
  provider_provenance: Schema.String,
});
export type ExportDescriptor = typeof ExportDescriptor.Type;
