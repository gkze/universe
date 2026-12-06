import { appVersion, shellQuote } from "#Build";
import { describe, expect, test } from "bun:test";

describe("Build helpers", () => {
  test("shellQuote single-quotes POSIX shell metacharacters safely", () => {
    expect(shellQuote("/usr/local/bin/node")).toBe("'/usr/local/bin/node'");
    expect(shellQuote("/tmp/$HOME/`id`/a'b")).toBe("'/tmp/$HOME/`id`/a'\\''b'");
  });

  test("appVersion is a non-empty semver string", () => {
    expect(appVersion).toMatch(/^\d+\.\d+\.\d+/u);
  });
});
