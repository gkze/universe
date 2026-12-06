import { describe, expect, it } from "bun:test";
import { command } from "#index";

describe("universe cli compositor", () => {
  it("mounts workspace package CLIs under universe", () => {
    expect(command.name).toBe("universe");
    const mounted = command.subcommands.flatMap((group) =>
      group.commands.map((subcommand) => subcommand.name),
    );
    expect(mounted).toEqual(["build-volume", "meerkat", "sync-bins"]);
  });
});
