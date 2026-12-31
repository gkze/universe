// Exercise owner-request through the real engine and private store layout.
import * as Testing from "effected/bun/testing";
import { Effect, FileSystem, Path, Schedule, Schema } from "effect";
import { ChildProcess } from "effect/process";
import { Run } from "effected/commands/Run";
import { expect } from "bun:test";

const privateMode = 0o700;
const statusRequests = 3;
const submitRequests = 2;
const timeout = "60 seconds";
const pollInterval = "10 millis";
const ownerConcurrency = "unbounded" as const;
const mac = { execution: "MacOSARM64", target: "MacOSARM64" } as const;
const hex32 = /^[a-f0-9]{64}$/u;
const statusRequest = { Status: {} };
const ownerOptions = { stdin: "ignore", killSignal: "SIGKILL" } as const;
const OwnerStatus = Schema.Struct({
  epoch: Schema.String.check(Schema.isPattern(hex32)),
  log_bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  checkpoint_limit: Schema.Int.check(Schema.isGreaterThan(0)),
  gate_state: Schema.Literals(["open", "draining", "stopped"]),
});
const SharedMetrics = Schema.Struct({
  value_hash: Schema.String.check(Schema.isPattern(hex32)),
  reused: Schema.Boolean,
  child_executions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  parent_executions: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  fresh_equal: Schema.Boolean,
});
type SharedMetrics = typeof SharedMetrics.Type;
const strict = { onExcessProperty: "error" } as const;
const decodeStatus = Schema.decodeEffect(Schema.fromJsonString(OwnerStatus), strict);
const decodeShared = Schema.decodeEffect(Schema.fromJsonString(SharedMetrics), strict);
type Field = Record<string, string | string[]>;
type Proposal = {
  platforms: typeof mac;
  instructions: Record<string, Field>[];
  expected: "Receipt";
};
type Job = { name: string; destination: string; content: string; proposal: Proposal };
type Ticket = { id: string; nonce: string };
const proposalFor = (content: string, file: string, destination: string): Proposal => ({
  platforms: mac,
  instructions: [
    { Text: { content } },
    { Tree: { names: [file] } },
    { Materialize: { destination } },
  ],
  expected: "Receipt",
});
const job = (name: string, destination = name): Job => ({
  name,
  destination,
  content: `${name}-payload`,
  proposal: proposalFor(`${name}-payload`, name, destination),
});
const ticketPayload = (requestId: string, ticket: Ticket) => ({
  request_id: requestId,
  id: ticket.id,
  nonce: ticket.nonce,
});
const parseTicket = (reply: string): Ticket => {
  const match = /^(?<id>[a-f0-9]{64})\/(?<nonce>[a-f0-9]{64})$/u.exec(reply);
  expect(match).not.toBeNull();
  return { id: match?.groups?.["id"] ?? "", nonce: match?.groups?.["nonce"] ?? "" };
};
const resultRoot = (root: string, id: string): string => `${root}/result-${id}`;
const resultFile = (root: string, item: Job, ticket: Ticket): string =>
  `${resultRoot(root, ticket.id)}/${item.destination}/${item.name}`;
const ownerCommand = (engine: string, target: string, request: unknown) =>
  ChildProcess.make(engine, ["owner-request", target, JSON.stringify(request)], ownerOptions);
const enginePath = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return yield* fs.realPath(path.resolve(import.meta.dir, "../.build/current/engine"));
});
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.realPath(yield* Testing.temporaryDirectory);
  const base = yield* fs.realPath(yield* Testing.temporaryDirectory);
  yield* fs.chmod(root, privateMode);
  const engine = yield* enginePath;
  const send = (request: unknown) => Run.text(ownerCommand(engine, root, request));
  const status = () => send(statusRequest).pipe(Effect.flatMap(decodeStatus));
  const submit = (requestId: string, proposal: Proposal) => ({
    Submit: { request_id: requestId, base, proposal },
  });
  const renew = (requestId: string, id: string, item: Job) => ({
    Renew: { request_id: requestId, id, base, proposal: item.proposal },
  });
  return { fs, root, engine, status, send, submit, renew };
});
type Fixture = Effect.Success<typeof fixture>;
const expectReply = (trial: Fixture, request: unknown, expected: string) =>
  Effect.gen(function* () {
    expect(yield* trial.send(request)).toBe(expected);
  });
const expectShared = (report: SharedMetrics, expected: readonly [number, number, boolean]) => {
  const [child_executions, parent_executions, reused] = expected;
  expect(report).toMatchObject({ child_executions, parent_executions, reused, fresh_equal: true });
};
const evalStep = (evaluator: "rule" | "transform", source: string, isolated: boolean) => ({
  SharedEval: { evaluator, source, branch: "left", isolated },
});
const sendEval = (trial: Fixture, step: unknown) =>
  trial.send(step).pipe(Effect.flatMap(decodeShared));
const submitTicket = (trial: Fixture, item: Job, requestId: string) =>
  trial
    .send(trial.submit(requestId, item.proposal))
    .pipe(Effect.map((reply) => ({ reply, ticket: parseTicket(reply) })));
type Submitted = Effect.Success<ReturnType<typeof submitTicket>>;
const finishAndDeliver = (trial: Fixture, item: Job, ticket: Ticket) =>
  Effect.gen(function* () {
    yield* expectReply(trial, { Finish: ticketPayload(`${item.name}-f`, ticket) }, "committed");
    const next = parseTicket(yield* trial.send(trial.renew(`${item.name}-r`, ticket.id, item)));
    expect(next.id).toBe(ticket.id);
    expect(next.nonce).not.toBe(ticket.nonce);
    yield* expectReply(trial, { Deliver: ticketPayload(`${item.name}-d`, next) }, "delivered");
    const content = yield* trial.fs.readFileString(resultFile(trial.root, item, next));
    expect(content).toBe(item.content);
    return next;
  });
Testing.effect("racing starters share one epoch and distinct request_ids differ", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    const [statuses, replies] = yield* Effect.all(
      [
        Effect.forEach(Array.from({ length: statusRequests }), () => trial.status()),
        Effect.forEach(Array.from({ length: submitRequests }), (_element, index) =>
          trial.send(trial.submit(`race-${index}`, job("shared").proposal)),
        ),
      ],
      { concurrency: ownerConcurrency },
    );
    expect(statuses).toHaveLength(statusRequests);
    expect(replies).toHaveLength(submitRequests);
    expect(new Set(statuses.map(({ epoch }) => epoch)).size).toBe(1);
    expect(statuses.every(({ gate_state }) => gate_state === "open")).toBe(true);
    const tickets = replies.map((reply) => parseTicket(reply));
    expect(tickets[0]?.id).toBe(tickets[1]?.id);
    expect(tickets[0]?.nonce).not.toBe(tickets[1]?.nonce);
  }).pipe(Effect.timeout(timeout)),
);
const competingJobs = [job("compete-a", "compete"), job("compete-b", "compete")] as const;
const independentJobs = [job("left"), job("right")] as const;
const submitAll = (trial: Fixture, items: readonly Job[]) =>
  Effect.all(
    items.map((item) => trial.send(trial.submit(`${item.name}-q`, item.proposal))),
    { concurrency: ownerConcurrency },
  );
const verifyCompeting = (trial: Fixture) =>
  Effect.gen(function* () {
    const replies = yield* submitAll(trial, competingJobs);
    expect(replies.filter((reply) => reply === "conflict")).toHaveLength(1);
    expect(replies.some((reply) => /^[a-f0-9]{64}\/[a-f0-9]{64}$/u.test(reply))).toBe(true);
    const entries = yield* trial.fs.readDirectory(trial.root);
    expect(entries.filter((name) => /^(?:stage-|result-|owner-staging$)/u.test(name))).toEqual([]);
  });
const verifyDisjoint = (trial: Fixture) =>
  Effect.gen(function* () {
    const replies = yield* submitAll(trial, independentJobs);
    for (const [index, item] of independentJobs.entries()) {
      yield* finishAndDeliver(trial, item, parseTicket(replies[index] ?? ""));
    }
    for (const item of [job("out-a", "out"), job("out-b", "out")]) {
      yield* finishAndDeliver(trial, item, (yield* submitTicket(trial, item, item.name)).ticket);
    }
  });
Testing.effect("competing destinations conflict while independent ones finish", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    yield* verifyCompeting(trial);
    yield* verifyDisjoint(trial);
  }).pipe(Effect.timeout(timeout)),
);
const startOwner = (trial: Fixture) =>
  Effect.gen(function* () {
    const owner = yield* ChildProcess.make(trial.engine, ["serve-idle", trial.root], ownerOptions);
    yield* trial.fs
      .exists(`${trial.root}/coordinator.sock`)
      .pipe(Effect.repeat({ until: Boolean, schedule: Schedule.spaced(pollInterval) }));
    return owner;
  });
type OwnerHandle = Effect.Success<ReturnType<typeof startOwner>>;
type Delivered = { ticket: Ticket; delivered: Ticket };
const commitJob = job("committed");
const fenceAndCommit = (trial: Fixture) =>
  Effect.gen(function* () {
    const cancelled = yield* submitTicket(trial, job("cancelled"), "sub-c");
    yield* expectReply(trial, { Cancel: ticketPayload("cancel", cancelled.ticket) }, "cancelled");
    yield* expectReply(trial, { Finish: ticketPayload("fin-c", cancelled.ticket) }, "stale");
    yield* expectReply(trial, { Resume: { id: cancelled.ticket.id } }, "cancelled");
    const committed = yield* submitTicket(trial, commitJob, "sub");
    yield* expectReply(trial, { Finish: ticketPayload("fin", committed.ticket) }, "committed");
    yield* expectReply(trial, { Cancel: ticketPayload("aft", committed.ticket) }, "stale");
    return committed;
  });
const verifyRestartTickets = (trial: Fixture, ticket: Ticket, committed: Submitted) =>
  Effect.gen(function* () {
    yield* expectReply(trial, { Cancel: ticketPayload("stale-c", ticket) }, "stale");
    yield* expectReply(trial, { Finish: ticketPayload("stale-f", ticket) }, "stale");
    yield* expectReply(trial, { Resume: { id: ticket.id } }, "pending");
    expect(yield* trial.send(trial.submit("sub", commitJob.proposal))).toBe(committed.reply);
    yield* expectReply(trial, trial.submit("sub", job("changed-commit").proposal), "mismatch");
    yield* expectReply(trial, { Finish: ticketPayload("fin", committed.ticket) }, "committed");
    yield* expectReply(trial, { Resume: { id: committed.ticket.id } }, "indeterminate");
  });
const verifyExistingResult = (trial: Fixture, committed: Submitted) =>
  Effect.gen(function* () {
    const existing = resultRoot(trial.root, committed.ticket.id);
    yield* trial.fs.makeDirectory(existing, { mode: privateMode });
    yield* expectReply(trial, { Resume: { id: committed.ticket.id } }, "indeterminate");
    const first = parseTicket(yield* trial.send(trial.renew("e", committed.ticket.id, commitJob)));
    yield* expectReply(trial, { Deliver: ticketPayload("del-e", first) }, "indeterminate");
    expect(yield* trial.fs.readDirectory(existing)).toEqual([]);
    yield* trial.fs.remove(existing, { recursive: true });
  });
const verifyCommittedDelivery = (trial: Fixture, committed: Submitted) =>
  Effect.gen(function* () {
    const next = parseTicket(yield* trial.send(trial.renew("ren", committed.ticket.id, commitJob)));
    yield* expectReply(trial, { Deliver: ticketPayload("del", next) }, "delivered");
    const content = yield* trial.fs.readFileString(resultFile(trial.root, commitJob, next));
    expect(content).toBe(commitJob.content);
    yield* expectReply(trial, { Resume: { id: committed.ticket.id } }, "delivered");
  });
const verifyDeliveredRecovery = (trial: Fixture, delivered: Delivered) =>
  Effect.gen(function* () {
    yield* expectReply(trial, { Resume: { id: delivered.ticket.id } }, "delivered");
    yield* trial.fs.remove(resultRoot(trial.root, delivered.delivered.id), { recursive: true });
    yield* expectReply(trial, { Resume: { id: delivered.ticket.id } }, "indeterminate");
  });
type Recovery = { owner: OwnerHandle; committed: Submitted; delivered: Delivered; pending: Ticket };
const verifyRecovery = (trial: Fixture, recovery: Recovery) =>
  Effect.gen(function* () {
    const initial = yield* trial.status();
    yield* recovery.owner.kill({ killSignal: "SIGKILL" });
    expect(yield* recovery.owner.exitStatus).toEqual({ _tag: "Signaled", signal: "SIGKILL" });
    expect((yield* trial.status()).epoch).not.toBe(initial.epoch);
    yield* verifyRestartTickets(trial, recovery.pending, recovery.committed);
    yield* verifyExistingResult(trial, recovery.committed);
    yield* verifyCommittedDelivery(trial, recovery.committed);
    yield* verifyDeliveredRecovery(trial, recovery.delivered);
  });
Testing.effect("cancellation and completion fence tickets and restart reconciles", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    const owner = yield* startOwner(trial);
    const committed = yield* fenceAndCommit(trial);
    const delivered = yield* submitTicket(trial, job("delivered"), "del-s");
    const finished = yield* finishAndDeliver(trial, job("delivered"), delivered.ticket);
    const { ticket: pending } = yield* submitTicket(trial, job("pending"), "pend-s");
    yield* verifyRecovery(trial, {
      owner,
      committed,
      delivered: { ticket: delivered.ticket, delivered: finished },
      pending,
    });
  }).pipe(Effect.timeout(timeout)),
);
Testing.effect("a fresh root creates the private owner store", () =>
  Effect.gen(function* () {
    const trial = yield* fixture;
    expect(yield* trial.status()).toMatchObject({ gate_state: "open" });
    expect(yield* trial.fs.exists(`${trial.root}/store/owner.db`)).toBe(true);
  }).pipe(Effect.timeout(timeout)),
);
const verifyShared = (trial: Fixture) =>
  Effect.gen(function* () {
    const owner = yield* startOwner(trial);
    const cold = yield* sendEval(trial, evalStep("rule", "Hello", false));
    expectShared(cold, [1, 1, false]);
    yield* owner.kill({ killSignal: "SIGKILL" });
    expect(yield* owner.exitStatus).toEqual({ _tag: "Signaled", signal: "SIGKILL" });
    for (const [evaluator, source, isolated, expected] of [
      ["transform", "Hello", false, [0, 1, false]],
      ["rule", "HELLO", false, [1, 0, true]],
      ["rule", "Hello", true, [1, 1, false]],
    ] as const) {
      expectShared(yield* sendEval(trial, evalStep(evaluator, source, isolated)), expected);
    }
  });
Testing.effect(
  "persists shared cross-evaluator reuse and early cutoff across owner SIGKILL restart",
  () => fixture.pipe(Effect.flatMap(verifyShared), Effect.timeout(timeout)),
);
