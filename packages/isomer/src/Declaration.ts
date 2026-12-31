/**
 * Represent the immutable artifact graph built by Goals. Lower it to a
 * bounded proposal for Declare and Rules using only the types from Schema,
 * so the embedded program can be bundled before generation.
 */
import { Array, Chunk, Pipeable } from "effect";
import type {
  ArtifactKind,
  CheckedProposal,
  Instruction,
  Platforms,
  Proposal,
  Receipt,
} from "#Schema";

export type Kind = typeof ArtifactKind.Type;
export type Environment = typeof Platforms.Type;
export type PlanRequest = {
  readonly target: "plan";
  readonly artifact: Declaration<Kind>;
  readonly platforms: Environment;
};

export type RealizeRequest = {
  readonly target: "realize";
  readonly plan: PlanRequest;
  readonly state: string;
  readonly sources: string;
  readonly snapshot?: (typeof Receipt.Type)["id"];
  readonly reads?: (typeof CheckedProposal.Type)["reads"];
};

type Operation = typeof Instruction.Type;

// Keep shared subtrees compact until admission. Even the sum of the individual
// JSON lengths (UTF-16 units, without separators) can already exceed the native
// byte limit. The generated boundary checks the complete encoded frame.
export class Declaration<Output extends Kind> extends Pipeable.Class {
  readonly #operations: Chunk.Chunk<Operation>;
  readonly #minimum: number;
  public readonly kind: Output;

  public constructor(
    kind: Output,
    operation: Operation,
    children: readonly Declaration<Kind>[] = [],
  ) {
    super();
    this.kind = kind;
    this.#minimum = Array.reduce(
      children,
      JSON.stringify(operation).length,
      (size, child) => size + child.#minimum,
    );
    this.#operations = Chunk.append(
      Chunk.flatMap(Chunk.fromIterable(children), (child) => child.#operations),
      operation,
    );
    Object.freeze(this);
  }

  public static request(goal: PlanRequest, limit: number): typeof Proposal.Type | undefined {
    const { artifact, platforms } = goal;
    if (artifact.#minimum >= limit) {
      return undefined;
    }
    return {
      expected: artifact.kind,
      instructions: structuredClone(Chunk.toReadonlyArray(artifact.#operations)),
      platforms,
    };
  }
}
