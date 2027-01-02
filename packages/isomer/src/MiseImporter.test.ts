/**
 * Verify mise.lock hint parsing, isolated mise environment construction,
 * Conda text and binary relocation, PyPI venv shebang rewriting and the
 * ExportDescriptor schema using disposable temporary directories.
 */
// oxlint-disable eslint/max-lines -- Fixture builders and relocation scenarios stay together in one suite.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schema } from "effect";
import {
  ExportDescriptor,
  buildIsolatedMiseEnv,
  codesignMachOBinaries,
  parseMiseLock,
  relocateCondaTree,
  relocatePypiVenv,
  runIsolatedMise,
} from "#MiseImporter";
import { describe, expect, test } from "bun:test";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { ScriptedSpawner } from "effected/commands/ScriptedSpawner";

const lockSource = `
lockfile_version = 4

[[tools.rust]]
version = "1.90.0"
backend = "core:rust"

[tools.rust."platforms.macos-arm64"]
url = "https://example.test/rust-macos.tar.zst"
checksum = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

[tools.rust."platforms.linux-x64"]
url = "https://example.test/rust-linux.tar.zst"
checksum = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

[[tools."conda:luajit"]]
version = "2.1.1744318430"
backend = "conda:luajit"

[tools."conda:luajit"."platforms.macos-arm64"]
url = "https://example.test/luajit.conda"
checksum = "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

[[tools.apple-sdk]]
version = "27.3"
backend = "apple-sdk:macos"
`;

describe("parseMiseLock", () => {
  test("extracts deterministic resolution hints from tool and platform tables", () => {
    const hints = Effect.runSync(parseMiseLock(lockSource));
    expect(hints).toEqual([
      {
        tool: "conda:luajit",
        platform: "macos-arm64",
        version: "2.1.1744318430",
        url: "https://example.test/luajit.conda",
        checksum: "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        backend: "conda:luajit",
      },
      {
        tool: "rust",
        platform: "linux-x64",
        version: "1.90.0",
        url: "https://example.test/rust-linux.tar.zst",
        checksum: "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        backend: "core:rust",
      },
      {
        tool: "rust",
        platform: "macos-arm64",
        version: "1.90.0",
        url: "https://example.test/rust-macos.tar.zst",
        checksum: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        backend: "core:rust",
      },
    ]);
  });

  Testing.effect("extracts uv and conda dependency hints from the repository mise.lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const source = yield* fs.readFileString(
        path.join(import.meta.dir, "..", "..", "..", "mise.lock"),
      );
      const hints = yield* parseMiseLock(source);
      expect(hints.filter((hint) => hint.backend === "pypi:yamllint")).toEqual([
        {
          tool: "yamllint",
          version: "1.38.0",
          backend: "pypi:yamllint",
          uv: {
            path: ".mise/locks/yamllint/1.38.0",
            digest: "sha256:7fbad041ac39f4a0d8820f010e8a5e4ec1a1e2afc5183ac2719fef03885e91dd",
          },
        },
      ]);
      expect(hints.filter((hint) => hint.tool === "conda:luajit")).toEqual([
        {
          tool: "conda:luajit",
          version: "2.1.1744318430",
          platform: "linux-x64",
          url: "https://conda.anaconda.org/conda-forge/linux-64/luajit-2.1.1744318430-h280c20c_0.conda",
          checksum: "sha256:ba8559635ebee997cfb3fe3ade3131bcae487e4b6e858770c2f0dc597b700044",
          backend: "conda:luajit",
          condaDependencies: [
            {
              package: "_openmp_mutex-4.5-20_gnu@5ccb58a007fe5626d5765256a0c18b6f",
              url: "https://conda.anaconda.org/conda-forge/linux-64/_openmp_mutex-4.5-20_gnu.conda",
              checksum: "sha256:1dd3fffd892081df9726d7eb7e0dea6198962ba775bd88842135a4ddb4deb3c9",
            },
            {
              package: "libgcc-16.2.0-ha9f2e26_10@5ccb58a007fe5626d5765256a0c18b6f",
              url: "https://conda.anaconda.org/conda-forge/linux-64/libgcc-16.2.0-ha9f2e26_10.conda",
              checksum: "sha256:33ebbb8512f7df4586553b20f8b3639cb7c317eff04f77157a24d5c5d9b7f108",
            },
            {
              package: "libgomp-16.2.0-he0feb66_10@5ccb58a007fe5626d5765256a0c18b6f",
              url: "https://conda.anaconda.org/conda-forge/linux-64/libgomp-16.2.0-he0feb66_10.conda",
              checksum: "sha256:8f10809bcc745bca927dabc57eac358045e22aa1382a07af40253d2c55b9dfd8",
            },
          ],
        },
        {
          tool: "conda:luajit",
          version: "2.1.1744318430",
          platform: "macos-arm64",
          url: "https://conda.anaconda.org/conda-forge/osx-arm64/luajit-2.1.1744318430-h1a92334_0.conda",
          checksum: "sha256:51cadbc5cc111fb0f8804c501603e22d03af38285f75f393c289b254408f47ed",
          backend: "conda:luajit",
          condaDependencies: [],
        },
      ]);
    }),
  );

  test("rejects unresolved conda deps, malformed uv entries and invalid package tables", () => {
    const missing = Effect.runSync(
      Effect.flip(
        parseMiseLock(`
[[tools."conda:demo"]]
version = "1.0.0"
backend = "conda:demo"
[tools."conda:demo"."platforms.linux-x64"]
url = "https://example.test/demo.conda"
checksum = "sha256:dddd"
conda_deps = ["missing@hash"]
`),
      ),
    );
    expect(missing.reason).toBe("InvalidLock");
    expect(missing.detail).toContain("missing@hash");
    const badUv = Effect.runSync(
      Effect.flip(
        parseMiseLock(`
[[tools.yamllint]]
version = "1.0.0"
backend = "pypi:yamllint"
uv = { path = ".mise/locks/yamllint/1.0.0" }
`),
      ),
    );
    expect(badUv.reason).toBe("InvalidLock");
    const badPackages = Effect.runSync(
      Effect.flip(
        parseMiseLock(`
[conda-packages.linux-x64."broken@hash"]
url = "https://example.test/broken.conda"
`),
      ),
    );
    expect(badPackages.reason).toBe("InvalidLock");
  });

  test("rejects malformed TOML and malformed tool tables", () => {
    const syntax = Effect.runSync(Effect.flip(parseMiseLock("tools = [")));
    expect(syntax.reason).toBe("InvalidLock");
    const shape = Effect.runSync(Effect.flip(parseMiseLock("[[tools.rust]]\nversion = 4\n")));
    expect(shape.reason).toBe("InvalidLock");
    expect(shape.detail).toContain("rust");
  });

  test("accepts a lock with no tools and skips platform rows without hints", () => {
    expect(Effect.runSync(parseMiseLock("lockfile_version = 4\n"))).toEqual([]);
    const partial = `
[[tools.local]]
version = "1.0.0"
[tools.local."platforms.macos-arm64"]
url = "https://example.test/local.tar.gz"
`;
    expect(Effect.runSync(parseMiseLock(partial))).toEqual([]);
  });
});

describe("buildIsolatedMiseEnv", () => {
  test("places every mise directory under the staging root", () => {
    const env = buildIsolatedMiseEnv("/tmp/isomer stage/");
    expect(env).toEqual({
      MISE_DATA_DIR: "/tmp/isomer stage/data",
      MISE_CACHE_DIR: "/tmp/isomer stage/cache",
      MISE_CONFIG_DIR: "/tmp/isomer stage/config",
      MISE_STATE_DIR: "/tmp/isomer stage/state",
    });
    expect(Object.keys(env).toSorted()).toEqual([
      "MISE_CACHE_DIR",
      "MISE_CONFIG_DIR",
      "MISE_DATA_DIR",
      "MISE_STATE_DIR",
    ]);
  });

  Testing.effect("keeps all isolated variables inside a disposable temporary directory", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const env = buildIsolatedMiseEnv(root);
      for (const value of Object.values(env)) expect(value.startsWith(`${root}/`)).toBe(true);
      expect(new Set(Object.values(env)).size).toBe(4);
      expect(Object.values(env).some((value) => value.includes("/.local/share/mise"))).toBe(false);
    }),
  );
});

describe("relocateCondaTree", () => {
  const magic = new Uint8Array([207, 250, 237, 254]);
  const encoder = new TextEncoder();

  const fixture = Effect.gen(function* () {
    const root = yield* Testing.temporaryDirectory;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const staging = path.join(root, "conda");
    const placeholder = "/opt/anaconda1anaconda2anaconda3";
    const textPlaceholder = "/short/prefix";
    const binaryFile = path.join(staging, "lib", "libdemo.dylib");
    const secondBinary = path.join(staging, "lib", "libzeta.dylib");
    const textFile = path.join(staging, "bin", "demo");
    yield* fs.makeDirectory(path.join(staging, "info"), { recursive: true });
    yield* Testing.writeFile(
      path.join(staging, "info", "paths.json"),
      JSON.stringify({
        paths: [
          {
            _path: "bin/demo",
            prefix_placeholder: textPlaceholder,
            file_mode: "text",
          },
          {
            _path: "lib/libdemo.dylib",
            prefix_placeholder: placeholder,
            file_mode: "binary",
          },
          {
            _path: "lib/libzeta.dylib",
            prefix_placeholder: placeholder,
            file_mode: "binary",
          },
          {
            _path: "share/static.txt",
          },
        ],
      }),
    );
    yield* Testing.writeFile(
      textFile,
      `#!/old/conda/python\nprefix=${textPlaceholder}\nother=${textPlaceholder}\n`,
    );
    const tail = encoder.encode("tail");
    const placeholderBytes = encoder.encode(placeholder);
    const binary = new Uint8Array(magic.length + placeholderBytes.length + 4 + tail.length);
    binary.set(magic, 0);
    binary.set(placeholderBytes, magic.length);
    binary.set(tail, magic.length + placeholderBytes.length + 4);
    yield* fs.makeDirectory(path.dirname(binaryFile), { recursive: true });
    yield* fs.writeFile(binaryFile, binary);
    yield* fs.writeFile(secondBinary, binary);
    return { staging, textFile, binaryFile, secondBinary, binary, placeholderBytes, tail };
  });

  Testing.effect("rewrites text placeholders and returns sorted binary paths for codesign", () =>
    Effect.gen(function* () {
      const data = yield* fixture;
      const fs = yield* FileSystem.FileSystem;
      const finalPrefix = "/opt/isomer/p/abcdef";

      const codesign = yield* relocateCondaTree(data.staging, finalPrefix);
      expect(codesign).toEqual([data.binaryFile, data.secondBinary]);

      const text = yield* fs.readFileString(data.textFile);
      expect(text).toBe(`#!/old/conda/python\nprefix=${finalPrefix}\nother=${finalPrefix}\n`);

      const bytes = yield* fs.readFile(data.binaryFile);
      expect(bytes.length).toBe(data.binary.length);
      for (const [index, byte] of magic.entries()) expect(bytes[index]).toBe(byte);
      const start = magic.length;
      const expected = new Uint8Array(data.placeholderBytes.length);
      expected.set(encoder.encode(finalPrefix), 0);
      expect(bytes.slice(start, start + expected.length)).toEqual(expected);
      const tailStart = start + data.placeholderBytes.length + 4;
      expect(bytes.slice(tailStart)).toEqual(data.tail);
    }),
  );

  Testing.effect("fails closed when the final prefix exceeds a binary placeholder", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(path.join(root, "info"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "lib"), { recursive: true });
      const binaryFile = path.join(root, "lib", "libbad.dylib");
      const original = encoder.encode("/short/ph");
      yield* fs.writeFile(binaryFile, original);
      yield* Testing.writeFile(
        path.join(root, "info", "paths.json"),
        JSON.stringify({
          paths: [
            { _path: "lib/libbad.dylib", prefix_placeholder: "/short/ph", file_mode: "binary" },
          ],
        }),
      );
      const failure = yield* Effect.flip(
        relocateCondaTree(root, "/opt/isomer/p/much-longer-prefix"),
      );
      expect(failure.reason).toBe("PlaceholderTooLong");
      const unchanged = yield* fs.readFile(binaryFile);
      expect(unchanged).toEqual(original);
    }),
  );

  Testing.effect("fails closed when a binary placeholder match is not NUL-terminated", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.makeDirectory(path.join(root, "info"), { recursive: true });
      yield* fs.makeDirectory(path.join(root, "lib"), { recursive: true });
      const binaryFile = path.join(root, "lib", "libunterminated.dylib");
      const placeholder = "/short/prefix";
      const original = encoder.encode(`head:${placeholder}`);
      yield* fs.writeFile(binaryFile, original);
      yield* Testing.writeFile(
        path.join(root, "info", "paths.json"),
        JSON.stringify({
          paths: [
            {
              _path: "lib/libunterminated.dylib",
              prefix_placeholder: placeholder,
              file_mode: "binary",
            },
          ],
        }),
      );
      const failure = yield* Effect.flip(relocateCondaTree(root, "/opt/a"));
      expect(failure.reason).toBe("InvalidPaths");
      expect(failure.detail).toContain("NUL-terminated");
      expect(yield* fs.readFile(binaryFile)).toEqual(original);
    }),
  );

  Testing.effect("rejects escaping paths and malformed paths.json", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(path.join(root, "info"), { recursive: true });
      yield* Testing.writeFile(path.join(root, "info", "paths.json"), "{");
      const malformed = yield* Effect.flip(relocateCondaTree(root, "/opt/isomer/p/a"));
      expect(malformed.reason).toBe("InvalidPaths");

      yield* Testing.writeFile(
        path.join(root, "info", "paths.json"),
        JSON.stringify({
          paths: [{ _path: "../outside", prefix_placeholder: "/short", file_mode: "text" }],
        }),
      );
      const escaping = yield* Effect.flip(relocateCondaTree(root, "/opt/isomer/p/a"));
      expect(escaping.reason).toBe("InvalidPath");
    }),
  );

  Testing.effect(
    "relocates suffixes inside NUL-terminated binary strings and pads after them",
    () =>
      Effect.gen(function* () {
        const root = yield* Testing.temporaryDirectory;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const staging = path.join(root, "conda");
        const placeholder = "/opt/anaconda1anaconda2anaconda3";
        const finalPrefix = "/opt/isomer/p/abcdef";
        yield* fs.makeDirectory(path.join(staging, "info"), { recursive: true });
        yield* fs.makeDirectory(path.join(staging, "lib"), { recursive: true });
        const binaryFile = path.join(staging, "lib", "libdemo.dylib");
        const suffix = encoder.encode("/lib/libdemo.dylib");
        const tail = encoder.encode("tail");
        const placeholderBytes = encoder.encode(placeholder);
        const segmentLength = placeholderBytes.length + suffix.length + 1;
        const content = new Uint8Array(magic.length + segmentLength + tail.length);
        content.set(magic, 0);
        content.set(placeholderBytes, magic.length);
        content.set(suffix, magic.length + placeholderBytes.length);
        content.set(tail, magic.length + segmentLength);
        yield* fs.writeFile(binaryFile, content);
        yield* Testing.writeFile(
          path.join(staging, "info", "paths.json"),
          JSON.stringify({
            paths: [
              {
                _path: "lib/libdemo.dylib",
                prefix_placeholder: placeholder,
                file_mode: "binary",
              },
            ],
          }),
        );
        const codesign = yield* relocateCondaTree(staging, finalPrefix);
        expect(codesign).toEqual([binaryFile]);
        const bytes = yield* fs.readFile(binaryFile);
        const rewritten = encoder.encode(`${finalPrefix}/lib/libdemo.dylib`);
        const expected = new Uint8Array(content.length);
        expected.set(magic, 0);
        expected.set(rewritten, magic.length);
        expected.set(tail, magic.length + segmentLength);
        expect(bytes).toEqual(expected);
        expect(bytes.length).toBe(content.length);
        const padding = bytes.slice(magic.length + rewritten.length, magic.length + segmentLength);
        expect(padding.every((byte) => byte === 0)).toBe(true);
      }),
  );

  Testing.effect("refuses symlinked rewrite targets and symlinked ancestors", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "conda");
      const outside = path.join(root, "outside");
      const placeholder = "/short/prefix";
      yield* fs.makeDirectory(path.join(staging, "info"), { recursive: true });
      yield* fs.makeDirectory(path.join(staging, "lib"), { recursive: true });
      yield* fs.makeDirectory(outside, { recursive: true });
      const outsideFile = path.join(outside, "evil.txt");
      const original = `prefix=${placeholder}\n`;
      yield* Testing.writeFile(outsideFile, original);
      const targetLink = path.join(staging, "lib", "link.txt");
      yield* fs.symlink(outsideFile, targetLink);
      const pathsJson = path.join(staging, "info", "paths.json");
      yield* Testing.writeFile(
        pathsJson,
        JSON.stringify({
          paths: [{ _path: "lib/link.txt", prefix_placeholder: placeholder, file_mode: "text" }],
        }),
      );
      const targetFailure = yield* Effect.flip(relocateCondaTree(staging, "/opt/isomer/p/a"));
      expect(targetFailure.reason).toBe("InvalidPath");
      expect(yield* fs.readFileString(outsideFile)).toBe(original);

      const ancestorLink = path.join(staging, "linked");
      yield* fs.symlink(outside, ancestorLink);
      yield* Testing.writeFile(
        pathsJson,
        JSON.stringify({
          paths: [{ _path: "linked/evil.txt", prefix_placeholder: placeholder, file_mode: "text" }],
        }),
      );
      const ancestorFailure = yield* Effect.flip(relocateCondaTree(staging, "/opt/isomer/p/a"));
      expect(ancestorFailure.reason).toBe("InvalidPath");
      expect(yield* fs.readFileString(outsideFile)).toBe(original);
    }),
  );

  Testing.effect("breaks shared hardlinks by writing a temp file and renaming it", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "conda");
      const placeholder = "/short/prefix";
      const finalPrefix = "/opt/isomer/p/abcdef";
      yield* fs.makeDirectory(path.join(staging, "info"), { recursive: true });
      yield* fs.makeDirectory(path.join(staging, "bin"), { recursive: true });
      const file = path.join(staging, "bin", "hard");
      const sibling = path.join(staging, "bin", "hardlink");
      const original = `prefix=${placeholder}\n`;
      yield* Testing.writeFile(file, original);
      yield* fs.link(file, sibling);
      yield* Testing.writeFile(
        path.join(staging, "info", "paths.json"),
        JSON.stringify({
          paths: [{ _path: "bin/hard", prefix_placeholder: placeholder, file_mode: "text" }],
        }),
      );
      yield* relocateCondaTree(staging, finalPrefix);
      expect(yield* fs.readFileString(file)).toBe(`prefix=${finalPrefix}\n`);
      expect(yield* fs.readFileString(sibling)).toBe(original);
      expect((yield* fs.readDirectory(path.join(staging, "bin"))).toSorted()).toEqual([
        "hard",
        "hardlink",
      ]);
    }),
  );

  Testing.effect("relocates large binary and text payloads without per-byte chunk blowup", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "large");
      const placeholder = "/placeholder/prefix/for/large/conda/relocation";
      const finalPrefix = "/opt/isomer/p/large";
      const fillerSize = 512 * 1024;
      const fillA = 65;
      const fillB = 66;
      const textPayload = `${"a".repeat(fillerSize)}${placeholder}/bin/tool${"b".repeat(fillerSize)}`;
      const binaryHead = new Uint8Array(fillerSize).fill(fillA);
      const binaryEntry = new TextEncoder().encode(`${placeholder}/lib:${placeholder}/lib64\0`);
      const binaryTail = new Uint8Array(fillerSize).fill(fillB);
      const binaryPayload = new Uint8Array(
        binaryHead.length + binaryEntry.length + binaryTail.length,
      );
      binaryPayload.set(binaryHead, 0);
      binaryPayload.set(binaryEntry, binaryHead.length);
      binaryPayload.set(binaryTail, binaryHead.length + binaryEntry.length);

      yield* Testing.writeFile(path.join(staging, "bin", "big.txt"), textPayload);
      yield* fs.makeDirectory(path.join(staging, "lib"), { recursive: true });
      yield* fs.writeFile(path.join(staging, "lib", "big.bin"), binaryPayload);
      yield* Testing.writeFile(
        path.join(staging, "info", "paths.json"),
        JSON.stringify({
          paths: [
            { _path: "bin/big.txt", prefix_placeholder: placeholder, file_mode: "text" },
            { _path: "lib/big.bin", prefix_placeholder: placeholder, file_mode: "binary" },
          ],
        }),
      );

      yield* relocateCondaTree(staging, finalPrefix);
      const relocatedText = yield* fs.readFileString(path.join(staging, "bin", "big.txt"));
      expect(relocatedText).toContain(`${finalPrefix}/bin/tool`);
      expect(relocatedText).not.toContain(placeholder);
      const relocatedBinary = yield* fs.readFile(path.join(staging, "lib", "big.bin"));
      expect(relocatedBinary.length).toBe(binaryPayload.length);
      const decodedSegment = new TextDecoder().decode(
        relocatedBinary.subarray(fillerSize, fillerSize + binaryEntry.length),
      );
      expect(decodedSegment.startsWith(`${finalPrefix}/lib:${finalPrefix}/lib64\0`)).toBe(true);
      expect(decodedSegment).not.toContain(placeholder);
    }),
  );
});

describe("codesignMachOBinaries", () => {
  Testing.effect(
    "skips non-Mach-O and synthetic magic-only fixtures without spawning codesign",
    () =>
      Effect.gen(function* () {
        const root = yield* Testing.temporaryDirectory;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const encoder = new TextEncoder();
        const fakeMachO = path.join(root, "fake");
        const placeholder = encoder.encode("/opt/anaconda1anaconda2anaconda3");
        const bytes = new Uint8Array(4 + placeholder.length);
        bytes.set(new Uint8Array([207, 250, 237, 254]), 0);
        bytes.set(placeholder, 4);
        yield* fs.writeFile(fakeMachO, bytes);
        const text = path.join(root, "text");
        yield* Testing.writeFile(text, "not a binary\n");
        const spawner = ScriptedSpawner.make(() => ({}));
        const signed = yield* codesignMachOBinaries([fakeMachO, text]).pipe(
          Effect.provide(spawner.layer),
        );
        expect(signed).toEqual([]);
        expect(spawner.spawns).toEqual([]);
      }),
  );

  Testing.effect("re-signs real Mach-O binaries deterministically in sorted order", () =>
    Effect.gen(function* () {
      if (process.platform !== "darwin") return;
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const source = "/bin/echo";
      if (!(yield* fs.exists(source))) return;
      const first = path.join(root, "first-echo");
      const second = path.join(root, "second-echo");
      yield* fs.copyFile(source, first);
      yield* fs.copyFile(source, second);
      const spawner = ScriptedSpawner.make(() => ({}));
      const signed = yield* codesignMachOBinaries([second, first, second]).pipe(
        Effect.provide(spawner.layer),
      );
      expect(signed).toEqual([first, second]);
      expect(
        spawner.spawns.map(({ command, args, extendEnv, cwd }) => ({
          command,
          args,
          extendEnv,
          cwd,
        })),
      ).toEqual([
        {
          command: "/usr/bin/codesign",
          args: ["--force", "--sign", "-", first],
          extendEnv: false,
          cwd: root,
        },
        {
          command: "/usr/bin/codesign",
          args: ["--force", "--sign", "-", second],
          extendEnv: false,
          cwd: root,
        },
      ]);
    }),
  );

  Testing.effect("actually ad-hoc signs a copied Mach-O binary on darwin", () =>
    Effect.gen(function* () {
      if (process.platform !== "darwin") return;
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const source = "/bin/echo";
      if (!(yield* fs.exists(source))) return;
      const target = path.join(root, "echo");
      yield* fs.copyFile(source, target);
      expect(yield* codesignMachOBinaries([target])).toEqual([target]);
      const verified = yield* Run.text(
        ChildProcess.make("/usr/bin/codesign", ["--verify", "--strict", target], {
          env: { PATH: "/usr/bin:/bin" },
          extendEnv: false,
          stdin: "ignore",
        }),
      );
      expect(verified).toBe("");
    }),
  );
});

describe("runIsolatedMise", () => {
  Testing.effect("invokes mise unprivileged inside isolated staging directories", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const miseBinary = Bun.which("mise");
      if (miseBinary === null) return;
      const output = yield* runIsolatedMise({ miseBinary, stagingDir: root, args: ["--version"] });
      expect(output.trim().length).toBeGreaterThan(0);
      const env = buildIsolatedMiseEnv(root);
      for (const dir of Object.values(env)) expect(yield* fs.exists(dir)).toBe(true);
    }),
  );

  Testing.effect(
    "passes only an explicit allowlisted environment and no ambient mise overrides",
    () =>
      Effect.gen(function* () {
        const root = yield* Testing.temporaryDirectory;
        const spawner = ScriptedSpawner.make(() => ({ stdout: "ok" }));
        const output = yield* runIsolatedMise({
          miseBinary: "/usr/local/bin/mise",
          stagingDir: root,
          args: ["install"],
        }).pipe(Effect.provide(spawner.layer));
        expect(output).toBe("ok");
        const [spawn] = spawner.spawns;
        expect(spawn).toBeDefined();
        if (spawn === undefined) return;
        expect(spawn.command).toBe("/usr/local/bin/mise");
        expect(spawn.args).toEqual(["install"]);
        expect(spawn.cwd).toBe(root);
        expect(spawn.extendEnv).toBe(false);
        const env = buildIsolatedMiseEnv(root);
        const pathValue = Bun.env["PATH"] ?? "/usr/bin:/bin";
        const tmpValue = Bun.env["TMPDIR"] ?? "/tmp";
        expect(spawn.env).toEqual({
          PATH: pathValue === "" ? "/usr/bin:/bin" : pathValue,
          HOME: root,
          TMPDIR: tmpValue === "" ? "/tmp" : tmpValue,
          ...env,
          MISE_YES: "1",
        });
        expect(Object.keys(spawn.env ?? {}).toSorted()).toEqual(
          [
            "HOME",
            "MISE_CACHE_DIR",
            "MISE_CONFIG_DIR",
            "MISE_DATA_DIR",
            "MISE_STATE_DIR",
            "MISE_YES",
            "PATH",
            "TMPDIR",
          ].toSorted(),
        );
        expect(spawn.env?.["MISE_GLOBAL_CONFIG_FILE"]).toBeUndefined();
        expect(spawn.env?.["MISE_ENV"]).toBeUndefined();
        expect(spawn.env?.["MISE_CONFIG_FILE"]).toBeUndefined();
      }),
  );

  Testing.effect("rejects a relative mise binary path before spawning", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const spawner = ScriptedSpawner.make(() => ({}));
      const failure = yield* Effect.flip(
        runIsolatedMise({ miseBinary: "bin/mise", stagingDir: root, args: ["--version"] }).pipe(
          Effect.provide(spawner.layer),
        ),
      );
      expect(failure.reason).toBe("InvalidPath");
      expect(spawner.spawns).toEqual([]);
    }),
  );
});

describe("relocatePypiVenv", () => {
  Testing.effect("rewrites bin shebangs and pyvenv.cfg home deterministically", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "venv");
      const finalPrefix = "/opt/isomer/p/venv123";
      const pythonPrefix = "/opt/isomer/p/python312";
      const tool = path.join(staging, "bin", "tool");
      const plain = path.join(staging, "bin", "plain");
      const envPython = path.join(staging, "bin", "other");
      const config = path.join(staging, "pyvenv.cfg");
      yield* Testing.writeFile(
        tool,
        `#!${staging}/bin/python3.12\r\nimport sys\r\nprint(sys.prefix)\r\n`,
      );
      yield* Testing.writeFile(plain, "no shebang here\n");
      yield* Testing.writeFile(envPython, "#!/usr/bin/env python3\nprint(1)\n");
      yield* Testing.writeFile(
        config,
        `home = ${staging}/python-bin\ninclude-system-site-packages = false\nversion = 3.12.0\n`,
      );

      const modified = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
      expect(modified).toEqual([tool, config]);
      expect(yield* fs.readFileString(tool)).toBe(
        `#!${finalPrefix}/bin/python3.12\r\nimport sys\r\nprint(sys.prefix)\r\n`,
      );
      expect(yield* fs.readFileString(plain)).toBe("no shebang here\n");
      expect(yield* fs.readFileString(envPython)).toBe("#!/usr/bin/env python3\nprint(1)\n");
      expect(yield* fs.readFileString(config)).toBe(
        `home = ${pythonPrefix}\ninclude-system-site-packages = false\nversion = 3.12.0\n`,
      );

      const second = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
      expect(second).toEqual([]);
    }),
  );

  Testing.effect("rejects a venv whose pyvenv.cfg has no home line", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const path = yield* Path.Path;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(path.join(root, "bin"), { recursive: true });
      yield* Testing.writeFile(path.join(root, "pyvenv.cfg"), "version = 3.12.0\n");
      const failure = yield* Effect.flip(
        relocatePypiVenv(root, "/opt/isomer/p/a", "/opt/isomer/p/python"),
      );
      expect(failure.reason).toBe("InvalidVenv");
    }),
  );

  Testing.effect("rewrites spaced shebangs, distlib wrappers and activate VIRTUAL_ENV", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "venv");
      const finalPrefix = "/opt/isomer/p/venv123";
      const pythonPrefix = "/opt/isomer/p/python312";
      const encoder = new TextEncoder();
      const bin = path.join(staging, "bin");
      yield* fs.makeDirectory(bin, { recursive: true });
      const spaced = path.join(bin, "spaced");
      yield* Testing.writeFile(spaced, `#! ${staging}/bin/python\nprint(1)\n`);
      const distlib = path.join(bin, "distlib");
      const wrapper = `#!${staging}/bin/python\n'''exec' '${staging}/bin/python' "$0" "$@"\n' '''\nprint(2)\n`;
      yield* Testing.writeFile(distlib, wrapper);
      const activate = path.join(bin, "activate");
      yield* Testing.writeFile(
        activate,
        `VIRTUAL_ENV='${staging}'\nexport VIRTUAL_ENV\nPATH="$VIRTUAL_ENV/bin"\n`,
      );
      const activateFish = path.join(bin, "activate.fish");
      yield* Testing.writeFile(activateFish, `set -gx VIRTUAL_ENV "${staging}"\n`);
      const macho = path.join(bin, "python3.12");
      const macBytes = new Uint8Array([
        207,
        250,
        237,
        254,
        ...encoder.encode(`${staging}/bin/python`),
        0,
      ]);
      yield* fs.writeFile(macho, macBytes);
      const elf = path.join(bin, "ld-linux");
      const elfBytes = new Uint8Array([
        127,
        69,
        76,
        70,
        ...encoder.encode(`${staging}/bin/python`),
        0,
      ]);
      yield* fs.writeFile(elf, elfBytes);
      const outside = path.join(root, "outside-tool");
      const outsideOriginal = `#!${staging}/bin/python\nprint(3)\n`;
      yield* Testing.writeFile(outside, outsideOriginal);
      yield* fs.symlink(outside, path.join(bin, "link"));
      const config = path.join(staging, "pyvenv.cfg");
      yield* Testing.writeFile(config, `home = ${staging}/python-bin\n`);
      const modified = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
      expect(modified).toEqual([spaced, distlib, activate, activateFish, config].toSorted());
      expect(yield* fs.readFileString(spaced)).toBe(`#! ${finalPrefix}/bin/python\nprint(1)\n`);
      expect(yield* fs.readFileString(distlib)).toBe(
        `#!${finalPrefix}/bin/python\n'''exec' '${finalPrefix}/bin/python' "$0" "$@"\n' '''\nprint(2)\n`,
      );
      expect(yield* fs.readFileString(activate)).toBe(
        `VIRTUAL_ENV='${finalPrefix}'\nexport VIRTUAL_ENV\nPATH="$VIRTUAL_ENV/bin"\n`,
      );
      expect(yield* fs.readFileString(activateFish)).toBe(`set -gx VIRTUAL_ENV "${finalPrefix}"\n`);
      expect(yield* fs.readFile(macho)).toEqual(macBytes);
      expect(yield* fs.readFile(elf)).toEqual(elfBytes);
      expect(yield* fs.readFileString(outside)).toBe(outsideOriginal);
    }),
  );

  Testing.effect("rejects a symlinked bin directory without rewriting its target", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "venv");
      const outsideBin = path.join(root, "outside-bin");
      yield* fs.makeDirectory(staging, { recursive: true });
      yield* fs.makeDirectory(outsideBin, { recursive: true });
      const outside = path.join(outsideBin, "tool");
      const original = `#!${staging}/bin/python\nprint(1)\n`;
      yield* Testing.writeFile(outside, original);
      yield* fs.symlink(outsideBin, path.join(staging, "bin"));
      yield* Testing.writeFile(path.join(staging, "pyvenv.cfg"), `home = ${staging}/python-bin\n`);
      const failure = yield* Effect.flip(
        relocatePypiVenv(staging, "/opt/isomer/p/a", "/opt/isomer/p/python"),
      );
      expect(failure.reason).toBe("InvalidVenv");
      expect(yield* fs.readFileString(outside)).toBe(original);
    }),
  );

  Testing.effect(
    "rewrites every pyvenv.cfg path key and relocates python symlinks without following them",
    () =>
      Effect.gen(function* () {
        const root = yield* Testing.temporaryDirectory;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const staging = path.join(root, "venv");
        const finalPrefix = "/opt/isomer/p/venv123";
        const pythonPrefix = "/opt/isomer/p/python312";
        const oldPythonPrefix = "/old/python/3.12";
        const bin = path.join(staging, "bin");
        yield* fs.makeDirectory(bin, { recursive: true });
        const config = path.join(staging, "pyvenv.cfg");
        yield* Testing.writeFile(
          config,
          [
            `home = ${oldPythonPrefix}/bin`,
            "include-system-site-packages = false",
            "version = 3.12.0",
            `executable = ${oldPythonPrefix}/bin/python3.12`,
            `base-prefix = ${oldPythonPrefix}`,
            `base-exec-prefix = ${oldPythonPrefix}`,
            `base-executable = ${oldPythonPrefix}/bin/python3.12`,
            `command = ${oldPythonPrefix}/bin/python3 -m venv ${staging}`,
            "",
          ].join("\n"),
        );
        const relative = path.join(bin, "python");
        yield* fs.symlink("python3", relative);
        const externalPython = path.join(bin, "python3");
        yield* fs.symlink(`${oldPythonPrefix}/bin/python3.12`, externalPython);
        const internalStagingPython = path.join(bin, "python3.12");
        yield* fs.symlink(`${staging}/bin/python3`, internalStagingPython);
        const outside = path.join(root, "outside");
        yield* Testing.writeFile(outside, "outside\n");
        const escapeLink = path.join(bin, "link");
        yield* fs.symlink(outside, escapeLink);

        const modified = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
        expect(modified).toEqual([externalPython, internalStagingPython, config].toSorted());
        expect(yield* fs.readLink(relative)).toBe("python3");
        expect(yield* fs.readLink(externalPython)).toBe(`${pythonPrefix}/bin/python3.12`);
        expect(yield* fs.readLink(internalStagingPython)).toBe(`${finalPrefix}/bin/python3`);
        expect(yield* fs.readLink(escapeLink)).toBe(outside);
        expect(yield* fs.readFileString(outside)).toBe("outside\n");
        expect(yield* fs.readFileString(config)).toBe(
          [
            `home = ${pythonPrefix}/bin`,
            "include-system-site-packages = false",
            "version = 3.12.0",
            `executable = ${pythonPrefix}/bin/python3.12`,
            `base-prefix = ${pythonPrefix}`,
            `base-exec-prefix = ${pythonPrefix}`,
            `base-executable = ${pythonPrefix}/bin/python3.12`,
            `command = ${pythonPrefix}/bin/python3 -m venv ${finalPrefix}`,
            "",
          ].join("\n"),
        );
        const second = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
        expect(second).toEqual([]);
      }),
  );

  Testing.effect("rejects python symlinks that escape staging without touching their target", () =>
    Effect.gen(function* () {
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "venv");
      const outside = path.join(root, "outside-python");
      yield* Testing.writeFile(outside, "outside\n");
      const bin = path.join(staging, "bin");
      yield* fs.makeDirectory(bin, { recursive: true });
      yield* Testing.writeFile(path.join(staging, "pyvenv.cfg"), `home = ${root}/python/bin\n`);
      const escape = path.join(bin, "python-evil");
      yield* fs.symlink(outside, escape);
      const failure = yield* Effect.flip(
        relocatePypiVenv(staging, "/opt/isomer/p/a", "/opt/isomer/p/python"),
      );
      expect(failure.reason).toBe("InvalidVenv");
      expect(yield* fs.readLink(escape)).toBe(outside);
      expect(yield* fs.readFileString(outside)).toBe("outside\n");
    }),
  );

  Testing.effect("relocates a real Python venv and runs bin/python3 from the final prefix", () =>
    Effect.gen(function* () {
      const python3 = Bun.which("python3");
      const uv = Bun.which("uv");
      if (python3 === null && uv === null) return;
      const root = yield* Testing.temporaryDirectory;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const staging = path.join(root, "venv");
      const finalPrefix = path.join(root, "relocated-venv");
      let created = false;
      if (python3 !== null)
        created = yield* Run.text(
          ChildProcess.make(python3, ["-m", "venv", staging], {
            extendEnv: true,
            stdin: "ignore",
          }),
        ).pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(false)),
        );
      else if (uv !== null)
        created = yield* Run.text(
          ChildProcess.make(uv, ["venv", "--no-project", staging], {
            extendEnv: true,
            stdin: "ignore",
          }),
        ).pipe(
          Effect.as(true),
          Effect.catch(() => Effect.succeed(false)),
        );
      expect(created).toBe(true);
      const originalConfig = yield* fs.readFileString(path.join(staging, "pyvenv.cfg"));
      const homeMatch = /^home\s*=\s*(?<home>.+)$/mu.exec(originalConfig);
      const home = homeMatch?.groups?.["home"]?.trim();
      if (home === undefined) return;
      const pythonPrefix = path.basename(home) === "bin" ? path.dirname(home) : home;
      const modified = yield* relocatePypiVenv(staging, finalPrefix, pythonPrefix);
      expect(modified.length).toBeGreaterThan(0);
      yield* fs.rename(staging, finalPrefix);
      expect(yield* fs.exists(staging)).toBe(false);
      const relocatedPython = path.join(finalPrefix, "bin", "python3");
      const pathValue = Bun.env["PATH"] ?? "/usr/bin:/bin";
      const tmpValue = Bun.env["TMPDIR"] ?? "/tmp";
      const output = yield* Run.text(
        ChildProcess.make(relocatedPython, ["-c", "import sys; print(sys.prefix)"], {
          cwd: finalPrefix,
          env: {
            PATH: pathValue === "" ? "/usr/bin:/bin" : pathValue,
            HOME: root,
            TMPDIR: tmpValue === "" ? "/tmp" : tmpValue,
          },
          extendEnv: false,
          stdin: "ignore",
        }),
      );
      const expectedPrefix = yield* fs.realPath(finalPrefix);
      expect(output.trim()).toBe(expectedPrefix);
      const relocatedConfig = yield* fs.readFileString(path.join(finalPrefix, "pyvenv.cfg"));
      expect(relocatedConfig).not.toContain(staging);
      const pip = path.join(finalPrefix, "bin", "pip");
      if (yield* fs.exists(pip)) {
        const pipText = yield* fs.readFileString(pip);
        expect(pipText).not.toContain(staging);
      }
    }),
  );
});

describe("ExportDescriptor", () => {
  test("decodes the verified export record handed to LockV1", () => {
    const descriptor = {
      slot: "tool-venv",
      target: "MacOSARM64" as const,
      fetch_digest: "a".repeat(64),
      tree_digest: "b".repeat(64),
      prefix_id: "0123456789abcdef0123456789abcdef",
      requires: ["openssl", "python"],
      provider_provenance: "mise@2026.12",
    };
    const decoded = Effect.runSync(Schema.decodeUnknownEffect(ExportDescriptor)(descriptor));
    expect(decoded).toEqual(descriptor);
  });
});
