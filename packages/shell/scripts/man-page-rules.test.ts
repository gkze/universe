import { HashMap, HashSet, Option } from "effect";
import { assign, isCommand, looksLikePage, merge, owns, placeOf, supplies } from "#man-page-rules";
import { describe, expect, test } from "bun:test";

describe("placeOf", () => {
  test.each([
    ["share/man/man1/git.1", { key: "man1/git.1", name: "git", loose: false }],
    ["man/man5/ssh_config.5", { key: "man5/ssh_config.5", name: "ssh_config", loose: false }],
    ["share/man/man3/EVP.3ssl", { key: "man3/EVP.3ssl", name: "EVP", loose: false }],
    [
      "share/man/man1/fido2-token.1.gz",
      { key: "man1/fido2-token.1.gz", name: "fido2-token", loose: false },
    ],
    ["rg-1/doc/rg.1", { key: "man1/rg.1", name: "rg", loose: true }],
    ["manpages/infisical.1.gz", { key: "man1/infisical.1.gz", name: "infisical", loose: true }],
    ["bin/gawk-5.4.2", { key: "man2/gawk-5.4.2", name: "gawk-5.4", loose: true }],
  ])("places %s", (file, place) => {
    expect(placeOf(file)).toEqual(Option.some(place));
  });

  test.each([
    ["a page in the wrong section's directory", "share/man/man1/ssh_config.5"],
    ["a file that isn't a page", "share/man/man1/README"],
    ["a loose file with a multi-digit suffix", "share/icons/hicolor.10"],
    ["a source file", "lib/foo.c"],
  ])("ignores %s", (_name, file) => {
    expect(placeOf(file)).toEqual(Option.none());
  });
});

describe("owns", () => {
  const openssh = owns(["ssh", "id", "sshd"]);
  test.each(["ssh", "ssh-keygen", "ssh_config", "sshd", "sshdconfig", "id", "id-tool"])(
    "claims %s",
    (name) => {
      expect(openssh(name)).toBe(true);
    },
  );
  test.each(["kinit", "idn2", "sh"])("leaves %s", (name) => {
    expect(openssh(name)).toBe(false);
  });
});

describe("supplies", () => {
  const others = supplies(HashSet.make("eza", "id"));
  test.each(["eza", "eza_colors", "eza_colors-explanation", "id-tool"])("supplies %s", (name) => {
    expect(others(name)).toBe(true);
  });
  test.each(["ezax", "idn2", "kinit"])("leaves %s", (name) => {
    expect(others(name)).toBe(false);
  });
});

describe("isCommand", () => {
  test.each(["rg", "python3.15", "python3.15-config", "capnpc-c++", "["])("%s is one", (name) => {
    expect(isCommand(name)).toBe(true);
  });
  test.each(["install.sh", "agy.1795855631291851000.old", "README.md"])("%s isn't", (name) => {
    expect(isCommand(name)).toBe(false);
  });
});

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe("looksLikePage", () => {
  test.each([
    ["roff", bytes(".TH RG 1\n")],
    ["a roff comment", bytes("'\\\" t\n")],
    ["gzip (its magic number, then deflate)", new Uint8Array([31, 139, 8])],
  ])("accepts %s", (_name, contents) => {
    expect(looksLikePage(contents)).toBe(true);
  });
  test.each([
    ["a program", bytes("\u007FELF")],
    ["an empty file", new Uint8Array()],
  ])("rejects %s", (_name, contents) => {
    expect(looksLikePage(contents)).toBe(false);
  });
});

describe("assign", () => {
  test("gives each bin directory to the deepest install above it", () => {
    expect(
      assign(
        [
          { name: "a", version: "1", installPath: "/i/a/1" },
          { name: "b", version: "1", installPath: "/i/a/1/vendor/b" },
          { name: "c", version: "1", installPath: "/i/c/1" },
        ],
        ["/i/a/1/bin", "/i/a/1/vendor/b/bin", "/i/a/10/bin", "/elsewhere/bin"],
      ),
    ).toEqual([
      { name: "a", version: "1", installPath: "/i/a/1", binDirs: ["/i/a/1/bin"] },
      {
        name: "b",
        version: "1",
        installPath: "/i/a/1/vendor/b",
        binDirs: ["/i/a/1/vendor/b/bin"],
      },
      { name: "c", version: "1", installPath: "/i/c/1", binDirs: [] },
    ]);
  });
});

describe("merge", () => {
  test("keeps the first tool's own page, reports another own copy, and prefers own to supplied", () => {
    const { pages, dropped } = merge([
      {
        tool: "a",
        pages: [
          { key: "man1/x.1", target: "/a/x.1", own: true },
          { key: "man1/z.1", target: "/a/z.1", own: false },
        ],
      },
      {
        tool: "b",
        pages: [
          { key: "man1/x.1", target: "/b/x.1", own: true },
          { key: "man1/y.1", target: "/b/y.1", own: true },
          { key: "man1/z.1", target: "/b/z.1", own: true },
        ],
      },
    ]);
    expect(
      HashMap.toEntries(pages)
        .map(([key, { tool }]) => [key, tool] as const)
        .toSorted(([first], [second]) => first.localeCompare(second)),
    ).toEqual([
      ["man1/x.1", "a"],
      ["man1/y.1", "b"],
      ["man1/z.1", "b"],
    ]);
    expect(dropped).toEqual([{ key: "man1/x.1", keptTool: "a", droppedTool: "b" }]);
  });
});
