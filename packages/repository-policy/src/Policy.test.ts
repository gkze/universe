import { describe, expect, it } from "bun:test";
import { inspect, packaging } from "#Policy";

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
    for (const name of ["README.md", "packages/demo/src/Example.test.ts"]) {
      expect(inspect(name, "PRIVATE@example.invalid", scope).map(({ rule }) => rule)).toEqual([
        "private-email",
      ]);
    }
  });
  it("checks package fork selectors separately from source attribution", () => {
    const pin = "github:sample/tool";
    expect(packaging(file, pin, scope.apps).map(({ rule }) => rule)).toEqual(["forge"]);
    expect(packaging("packages/demo/README.md", pin, scope.apps)).toEqual([]);
    expect(packaging("apps/user-sample/mise.toml", pin, scope.apps)).toEqual([]);
  });
});
