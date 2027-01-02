import { describe, expect, it } from "bun:test";
import { inspect, npmInMise, packaging } from "#Policy";

describe("repository boundaries", () => {
  const scope = { apps: ["user-sample", "device-sample"], emails: ["private@example.invalid"] };
  const file = "packages/demo/mise.toml";
  it("reports deployment coupling without echoing sensitive values", () => {
    const findings = inspect(
      file,
      [
        "github:sample/tool",
        "apps/device-sample/config",
        "PRIVATE@example.invalid",
        ["", "Users", "fixture", "src"].join("/"),
      ].join("\n"),
      scope,
    );
    expect(findings.map(({ rule, line }) => [rule, line])).toEqual([
      ["private-email", 3],
      ["home", 4],
      ["composition", 2],
    ]);
    expect(JSON.stringify(findings)).not.toContain("example");
  });
  it("moves signing selectors into the user app without printing the key", () => {
    const text = `signingkey = ${"ab".repeat(20)}`;
    expect(inspect(file, text, scope).map(({ rule }) => rule)).toEqual(["identity"]);
    expect(inspect("apps/user-sample/files/git/user", text, scope)).toEqual([]);
  });
  it("keeps composition in the app and permits source attribution", () => {
    expect(inspect("apps/user-sample/mise.toml", "github:sample/tool", scope)).toEqual([]);
    expect(inspect("packages/demo/README.md", "https://github.com/sample/tool", scope)).toEqual([]);
    expect(
      packaging("packages/demo/scripts/tool.ts", "", scope.apps).map(({ rule }) => rule),
    ).toEqual(["scripts"]);
    expect(packaging("packages/skills/scripts/tool.ts", "", scope.apps)).toEqual([]);
  });
  it("matches exact deployment names and reports the first matching line", () => {
    expect(inspect(file, "apps/user-sample-two/config\nmyapps/device-sample", scope)).toEqual([]);
    expect(
      inspect(file, "apps/device-sample/config\napps/user-sample", scope).map(({ line }) => line),
    ).toEqual([1]);
  });
  it("keeps email checks active in docs and test fixtures", () => {
    for (const name of ["README.md", "packages/demo/src/Example.test.ts"])
      expect(inspect(name, "PRIVATE@example.invalid", scope).map(({ rule }) => rule)).toEqual([
        "private-email",
      ]);
  });
  it("checks package fork selectors separately from source attribution", () => {
    const pin = "github:sample/tool";
    expect(packaging(file, pin, scope.apps).map(({ rule }) => rule)).toEqual(["forge"]);
    expect(packaging("packages/demo/README.md", pin, scope.apps)).toEqual([]);
    expect(packaging("apps/user-sample/mise.toml", pin, scope.apps)).toEqual([]);
  });
  it("requires ~/Applications appdir on GUI casks unless documented system-level", () => {
    expect(
      packaging(file, '"brew-cask:demo" = "latest"\n', scope.apps).map(({ rule, line }) => [
        rule,
        line,
      ]),
    ).toEqual([["user-appdir", 1]]);
    expect(
      packaging(file, '"brew-cask:demo" = { appdir = "~/Applications" }\n', scope.apps),
    ).toEqual([]);
    expect(packaging(file, '"brew-cask:font-demo" = "latest"\n', scope.apps)).toEqual([]);
    expect(
      packaging(
        file,
        '# System-level: requires /Applications\n"brew-cask:demo" = "latest"\n',
        scope.apps,
      ),
    ).toEqual([]);
    expect(
      packaging(
        file,
        '# System-level: requires /Applications\n[bootstrap.packages]\n"brew-cask:demo" = { appdir = "/Applications" }\n',
        scope.apps,
      ),
    ).toEqual([]);
  });
  it("forbids npm: tools in mise.toml when the unit owns a package.json", () => {
    const toml = '[tools]\n"npm:squawk-cli" = "latest"\n';
    expect(npmInMise(file, toml, true).map(({ rule, line }) => [rule, line])).toEqual([
      ["npm-in-mise", 2],
    ]);
    expect(npmInMise(file, toml, false)).toEqual([]);
  });
  it("parses multi-line inline tables for cask appdir", () => {
    expect(
      packaging(file, '"brew-cask:demo" = {\n  appdir = "~/Applications",\n}\n', scope.apps),
    ).toEqual([]);
    expect(
      packaging(file, '"brew-cask:demo" = {\n  os = "macos",\n}\n', scope.apps).map(
        ({ rule, line }) => [rule, line],
      ),
    ).toEqual([["user-appdir", 1]]);
  });
  it("parses table headers for cask appdir", () => {
    expect(
      packaging(
        file,
        '[bootstrap.packages."brew-cask:demo"]\nappdir = "~/Applications"\n',
        scope.apps,
      ),
    ).toEqual([]);
    expect(
      packaging(file, '[bootstrap.packages."brew-cask:demo"]\nos = "macos"\n', scope.apps).map(
        ({ rule, line }) => [rule, line],
      ),
    ).toEqual([["user-appdir", 1]]);
  });
  it("parses multi-line inline tables and table headers for npm: tools", () => {
    const multiline = '[tools]\n"npm:squawk-cli" = {\n  version = "latest",\n}\n';
    expect(npmInMise(file, multiline, true).map(({ rule, line }) => [rule, line])).toEqual([
      ["npm-in-mise", 2],
    ]);
    const header = '[tools."npm:squawk-cli"]\nversion = "latest"\n';
    expect(npmInMise(file, header, true).map(({ rule, line }) => [rule, line])).toEqual([
      ["npm-in-mise", 1],
    ]);
  });
});
