import { aliases, missing, parents } from "#man-page-coverage";
import { describe, expect, test } from "bun:test";
import { HashMap } from "effect";

describe("missing", () => {
  test("lists the commands no page in any section is named after", () => {
    expect(
      missing(
        ["zed", "git", "ssh_config", "rg"],
        ["man1/git.1", "man5/ssh_config.5", "man1/rg.1.gz"],
      ),
    ).toEqual(["zed"]);
  });
});

const executable = (name: string, real: string) => ({ name, path: `/bin/${name}`, real });

describe("aliases", () => {
  test("gives a command the pages of another name for the same file", () => {
    const result = aliases(HashMap.make(["man1/gawk.1.gz", "/g.1.gz"]), [
      executable("gawk", "/gawk-5"),
      executable("awk", "/gawk-5"),
      executable("gawk-5", "/gawk-5"),
      executable("nawk", "/other"),
    ]);
    expect(
      HashMap.toEntries(result).toSorted(([first], [second]) => first.localeCompare(second)),
    ).toEqual([
      ["man1/awk.1.gz", "/g.1.gz"],
      ["man1/gawk-5.1.gz", "/g.1.gz"],
    ]);
  });
});

describe("parents", () => {
  test("gives a command the page of its longest documented prefix", () => {
    const result = parents(
      HashMap.make(["man1/git.1", "/git.1"], ["man1/git-credential.1", "/gc.1"]),
      ["git-credential-osxkeychain", "zed-x"],
    );
    expect(HashMap.toEntries(result)).toEqual([["man1/git-credential-osxkeychain.1", "/gc.1"]]);
  });
});
