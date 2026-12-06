import { aliases, missing, parents } from "#man-page-coverage";
import { describe, expect, test } from "bun:test";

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
    expect([
      ...aliases(new Map([["man1/gawk.1.gz", "/g.1.gz"]]), [
        executable("gawk", "/gawk-5"),
        executable("awk", "/gawk-5"),
        executable("gawk-5", "/gawk-5"),
        executable("nawk", "/other"),
      ]),
    ]).toEqual([
      ["man1/awk.1.gz", "/g.1.gz"],
      ["man1/gawk-5.1.gz", "/g.1.gz"],
    ]);
  });
});

describe("parents", () => {
  test("gives a command the page of its longest documented prefix", () => {
    expect([
      ...parents(
        new Map([
          ["man1/git.1", "/git.1"],
          ["man1/git-credential.1", "/gc.1"],
        ]),
        ["git-credential-osxkeychain", "zed-x"],
      ),
    ]).toEqual([["man1/git-credential-osxkeychain.1", "/gc.1"]]);
  });
});
