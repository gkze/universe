/// <reference types="node" />
import app from "#app";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";

type Factory = Parameters<typeof app.evaluate>[0];
type Push = Awaited<ReturnType<typeof app.evaluate>>["webhooks"]["push"];
type Context = Parameters<Push["handle"]>[0];
const callbackUrl = "https://example.invalid/callback";
const secret = "fixture";
const sha = "a".repeat(40);

const fixture = async (responses: readonly Response[]) => {
  const requests: string[] = [];
  const writes: unknown[] = [];
  const context = {
    app: { accounts: { github: { fields: { token: "fixture" } } } },
    fetch: (url: string, init: RequestInit) => {
      requests.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
      return Promise.resolve(
        responses[requests.length - 1] ?? new Response(undefined, { status: 500 }),
      );
    },
    cache: {
      write: (entries: unknown) => {
        writes.push(entries);
        return Promise.resolve();
      },
    },
  };
  // Supply only the host services exercised by this app.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Executor creates the full host context.
  const definition = await app.evaluate(context as unknown as Factory);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Same partial host for the webhook.
  const ctx = context as unknown as Context;
  const input = {
    config: {},
    callbackUrl,
    secret,
    subscriptionId: "test",
    account: ctx.app.accounts.github,
  };
  const { push } = definition.webhooks;
  const deliver = async (payload: unknown, valid = true) => {
    const body = JSON.stringify(payload);
    const signature = createHmac("sha256", valid ? secret : "wrong")
      .update(body)
      .digest("hex");
    const request = new Request(callbackUrl, {
      method: "POST",
      body,
      headers: {
        "x-hub-signature-256": `sha256=${signature}`,
        "x-github-event": "push",
      },
    });
    const response = await push.handle(ctx, { ...input, state: { hookId: 1 }, request });
    return response.status;
  };
  return { deliver, requests, writes, push, ctx, input };
};

const main = { ref: "refs/heads/main" };
const unrelated = [{ added: ["packages/skills/files/skills-old/demo"] }];
void test("reject unsigned changes and ignore other branches and adjacent paths", async () => {
  const { deliver, requests } = await fixture([]);
  assert.equal(await deliver(main, false), 401);
  assert.equal(await deliver({ ref: "refs/heads/dev" }), 204);
  assert.equal(await deliver({ ...main, commits: unrelated }), 204);
  assert.deepEqual(requests, []);
});

for (const event of [
  { commits: [{ removed: ["packages/skills/files/skills/demo/SKILL.md"] }] },
  { commits: unrelated, forced: true },
  { commits: unrelated, size: 2 },
  { commits: [] },
]) {
  void test(`resolve current main on replay or incomplete history ${JSON.stringify(event)}`, async () => {
    const { deliver, writes } = await fixture([Response.json({ sha })]);
    assert.equal(await deliver({ ...main, ...event, after: "b".repeat(40) }), 204);
    assert.partialDeepStrictEqual(writes, [[{ value: sha }]]);
  });
}

void test("duplicate and reordered pushes always resolve the current tip", async () => {
  const latest = "c".repeat(40);
  const events = [sha, latest, sha, sha];
  const { deliver, writes } = await fixture(events.map(() => Response.json({ sha: latest })));
  const statuses = await Promise.all(
    events.map((after) => deliver({ ...main, after, forced: true })),
  );
  assert.deepEqual(
    statuses,
    events.map(() => 204),
  );
  assert.partialDeepStrictEqual(
    writes,
    events.map(() => [{ value: latest }]),
  );
});

void test("an invalid tip never replaces the catalog", async () => {
  const { deliver, writes } = await fixture([Response.json({ sha: "main" })]);
  await assert.rejects(deliver(main), /invalid commit SHA/u);
  assert.deepEqual(writes, []);
});

void test("reuse a callback on a later page and tolerate an already deleted hook", async () => {
  const hook = { id: 101, config: { url: callbackUrl } };
  const first = Array.from({ length: 100 }, (_value, id) => ({
    id,
    config: { url: "https://example.invalid/other" },
  }));
  const { push, ctx, input, requests } = await fixture([
    Response.json(first),
    Response.json([hook]),
    Response.json(hook),
    new Response(undefined, { status: 404 }),
  ]);
  const state = await push.register(ctx, input);
  assert.deepEqual(state, { hookId: 101 });
  await push.unregister(ctx, { ...input, state });
  assert.deepEqual(requests.slice(2), [
    "PATCH /repos/gkze/universe/hooks/101",
    "DELETE /repos/gkze/universe/hooks/101",
  ]);
});

void test("create a missing callback and surface failed cleanup", async () => {
  const { push, ctx, input, requests } = await fixture([
    Response.json([]),
    Response.json({ id: 42, config: { url: callbackUrl } }),
    new Response(undefined, { status: 403 }),
  ]);
  const state = await push.register(ctx, input);
  assert.equal(requests[1], "POST /repos/gkze/universe/hooks");
  await assert.rejects(push.unregister(ctx, { ...input, state }), /HTTP 403/u);
});
