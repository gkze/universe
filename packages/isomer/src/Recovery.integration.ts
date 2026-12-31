/**
 * Exercise ticket recovery through the standalone engine. Refuse silent store
 * re-initialization over surviving objects after database loss, and restore an
 * exact live backup to check the separate offline rekey requirement.
 */
import * as Testing from "effected/bun/testing";
import { applied, mac, transformer, workspace } from "#StandaloneFixture";
import { Effect } from "effect";
import { evaluate } from "#Client";
import { expect } from "bun:test";
import { materialize } from "#Goals";
import { plan } from "#Requests";

const admitted = Effect.gen(function* () {
  const env = yield* workspace;
  yield* env.fs.writeFile(`${env.sources}/tool`, transformer);
  const request = plan(materialize(applied("original", "output"), "dist"), mac);
  const { proposal } = yield* evaluate(request);
  const job = yield* env.submit(proposal);
  const cancel = env.execute("cancel", JSON.stringify(job));
  return { ...env, job, proposal, cancel };
});

type Trial = Effect.Success<typeof admitted>;

const checkRecovery = Effect.fn(function* ({
  fs,
  sources,
  job,
  cancel,
  submit,
  proposal,
  pending,
  resume,
}: Trial) {
  const current = yield* submit(proposal);
  expect(current).toEqual({ ...job, nonce: current.nonce });
  expect(current.nonce).not.toBe(job.nonce);
  expect((yield* Effect.flip(cancel)).stdout).toContain('"InvalidRequest"');
  expect(yield* pending).toEqual([current]);
  yield* fs.remove(sources, { recursive: true });
  const result = yield* resume(current.id);
  expect(result.reused).toBe(false);
  expect(yield* fs.readFileString(`${result.destination}/output`)).toBe("Aello");
  return current;
});

Testing.effect("a lost database refuses silent re-init over surviving sha256 objects", () =>
  Effect.gen(function* () {
    const trial = yield* admitted;
    const { fs, root, cancel, submit, proposal } = trial;
    yield* cancel;
    yield* fs.remove(`${root}/store`, { recursive: true });
    const failed = yield* Effect.flip(submit(proposal));
    expect("stdout" in failed ? failed.stdout : "").toContain('"Storage"');
    expect(yield* fs.exists(`${root}/store`)).toBe(false);
  }),
);

const restoreLiveTicket = Effect.fn(function* ({ fs, root, cancel }: Trial) {
  const backup = `${root}-backup`;
  yield* fs.copy(root, backup);
  yield* cancel;
  yield* fs.remove(root, { recursive: true });
  yield* fs.rename(backup, root);
  const privateMode = 0o700;
  yield* fs.chmod(root, privateMode);
});

Testing.effect("offline rekey fences a restored live ticket without losing its snapshot", () =>
  Effect.gen(function* () {
    const trial = yield* admitted;
    yield* restoreLiveTicket(trial);
    const refreshed = yield* trial.rekey;
    expect(refreshed).toEqual([yield* checkRecovery(trial)]);
  }),
);
