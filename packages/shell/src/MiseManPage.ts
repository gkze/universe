/**
 * The man page of mise itself, beside it. mise isn't one of its own tools (its
 * installer puts the bare binary in `~/.local/bin`), so ManPages.ts finds
 * no page for it. This writes the page the way mise's repository builds it:
 * `usage` renders the spec `mise usage` prints, so the page always matches
 * the installed binary. It goes in `share/man/man1` beside the `bin`
 * directory mise is in, where macOS's `man` finds it with no MANPATH entry,
 * as the release tarball lays it out.
 */
import { Array, Config, Effect, FileSystem, Option, Path, Schema } from "effect";
import { Mise } from "#Mise";
import { StagedFile } from "effected/files/StagedFile";
import { isExecutable } from "#ManPageSources";

/** Rendering or placing mise's own man page failed. */
export class MiseManPageError extends Schema.TaggedError<MiseManPageError>()("MiseManPageError", {
  message: Schema.String,
}) {}

/** A program in a `bin` directory: its prefix and name. */
const inBin = /^(?<prefix>.*)\/bin\/(?<name>[^/]+)$/u;

/**
 * Where `man` finds a program's page without a MANPATH entry: under
 * `share/man` beside the `bin` directory it's in.
 * @param program - The program's path.
 * @returns The page's path, if the program is in a directory named `bin`.
 */
export const pageBeside = (program: string): Option.Option<string> =>
  Option.fromNullishOr(inBin.exec(program)?.groups).pipe(
    Option.map(({ prefix = "", name = "" }) => `${prefix}/share/man/man1/${name}.1`),
  );

/** The first executable `mise` on `PATH`, the one `Mise` runs. */
const miseOnPath = Effect.fn("miseOnPath")(function* () {
  const path = yield* Path.Path;
  const dirs = (yield* Config.String("PATH")).split(":").filter((dir) => dir !== "");
  const dir = yield* Effect.findFirst(dirs, (entry) => isExecutable(path.join(entry, "mise"))).pipe(
    Effect.flatMap(Effect.fromOption),
    Effect.catchTag("NoSuchElementError", () =>
      Effect.fail(new MiseManPageError({ message: "mise isn't on PATH" })),
    ),
  );
  return path.join(dir, "mise");
});

/**
 * Write mise's page beside the `mise` on PATH, from its usage spec, with
 * `usage` from the tools mise selects in `home`.
 * @returns The page, and the files whose change makes it stale.
 */
export const writeMisePage = Effect.fn("writeMisePage")(function* (home: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const mise = yield* Mise;
  const binary = yield* miseOnPath();
  const page = yield* Effect.fromOption(pageBeside(binary)).pipe(
    Effect.mapError(
      () => new MiseManPageError({ message: `${binary} isn't in a bin directory man searches` }),
    ),
  );
  const spec = yield* fs.makeTempFileScoped({ suffix: ".usage.kdl" });
  yield* fs.writeFileString(spec, yield* mise.usage(home));
  yield* fs.makeDirectory(path.dirname(page), { recursive: true });
  // NO_COLOR, as mise's own render task sets, keeps escapes out of the page.
  yield* StagedFile.replace(page, (temporary) =>
    mise.exec(home, ["usage", "generate", "manpage", "--file", spec, "--out-file", temporary], {
      NO_COLOR: "1",
    }),
  );
  // `mise self-update` and the installer replace the binary, which leaves
  // the page stale.
  return { page, inputs: Array.of(binary) };
}, Effect.scoped);
