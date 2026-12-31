/**
 * Ask Client to inspect a declaration or realize it with explicit state and
 * input authority. Constructing the graph itself requires neither.
 */
import type { Declaration, Environment, Kind, PlanRequest, RealizeRequest } from "#Declaration";

export const plan = (artifact: Declaration<Kind>, platforms: Environment): PlanRequest =>
  Object.freeze({ target: "plan", artifact, platforms: Object.freeze({ ...platforms }) });

// Capture the generated read variants and their fields together. Neither
// a caller's mutable input nor a later edit of the request may remove a guard.
const immutableReads = (reads: NonNullable<RealizeRequest["reads"]>) =>
  Object.freeze(
    structuredClone(reads).map((read) => {
      for (const fields of Object.values(read)) {
        Object.freeze(fields);
      }
      return Object.freeze(read);
    }),
  );

// Snapshot only the declared paths. Materializations stay beneath the private state root.
export const realize = (
  request: PlanRequest,
  {
    state,
    sources,
    reads,
    snapshot,
  }: Pick<RealizeRequest, "state" | "sources" | "reads" | "snapshot">,
): RealizeRequest =>
  Object.freeze({
    target: "realize",
    plan: request,
    state,
    sources,
    ...(snapshot === undefined ? {} : { snapshot }),
    ...(reads === undefined ? {} : { reads: immutableReads(reads) }),
  });
