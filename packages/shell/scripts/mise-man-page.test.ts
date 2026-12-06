import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { pageBeside } from "#mise-man-page";

describe("pageBeside", () => {
  test.each([
    ["/Users/a/.local/bin/mise", "/Users/a/.local/share/man/man1/mise.1"],
    ["/opt/homebrew/bin/mise", "/opt/homebrew/share/man/man1/mise.1"],
  ])("puts %s's page under share/man beside its bin directory", (program, page) => {
    expect(pageBeside(program)).toEqual(Option.some(page));
  });

  test.each([["/Users/a/.local/mise"], ["/usr/sbin/mise"], ["mise"]])(
    "finds no page for %s, which isn't in a bin directory",
    (program) => {
      expect(pageBeside(program)).toEqual(Option.none());
    },
  );
});
