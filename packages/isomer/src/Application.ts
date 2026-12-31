/**
 * Compose a macOS application plan from a required bundler, executable,
 * and a resource tree. Goals supplies the graph operations. The bundler
 * must accept the two named inputs as positional arguments.
 */
import { Data, Effect } from "effect";
import { Files, invoke } from "#Goals";
import { Declaration } from "#Declaration";

class InvalidApplication extends Data.TaggedError("InvalidApplication") {}

const hasKind = (value: unknown, kind: "Tool" | "Executable" | "Directory") =>
  value instanceof Declaration && value.kind === kind;

export const MacOS = {
  application: (app: {
    readonly bundler: Declaration<"Tool">;
    readonly executable: Declaration<"Executable">;
    readonly resources: Declaration<"Directory">;
  }): Effect.Effect<Declaration<"Directory">, InvalidApplication> => {
    const { bundler, executable, resources } = app;
    if (
      !hasKind(bundler, "Tool") ||
      !hasKind(executable, "Executable") ||
      !hasKind(resources, "Directory")
    ) {
      return Effect.fail(new InvalidApplication());
    }
    return Effect.succeed(
      invoke({
        tool: bundler,
        inputs: Files.tree({ executable, resources }),
        arguments: ["executable", "resources"],
        result: "Directory",
        targets: ["MacOSARM64"],
      }),
    );
  },
};
