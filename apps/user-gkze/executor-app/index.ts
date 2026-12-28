/**
 * Serves this repository's Agent Skills from Executor.
 *
 * The skills live in `packages/skills/files/skills` on GitHub. A push webhook
 * resolves the current main tip after a possible skills change. Reads use that
 * commit until it expires, then follow main through the framework cache.
 */
import type { Infer, Webhook, WebhookContext } from "apps";
import {
  array,
  boolean,
  decodeJson,
  defineApp,
  defineProvider,
  dynamicSkills,
  number,
  object,
  secrets,
  string,
} from "apps";
import { githubSkills } from "apps/skills";

const repository = "gkze/universe";
const branch = "main";
const skillsPath = "packages/skills/files/skills";
const api = `https://api.github.com/repos/${repository}`;
const hooksUrl = `${api}/hooks`;

/** Cache key of the last pushed commit that changed the skills. */
const pushedCommit = ["pushed-commit", repository, branch, skillsPath];

const tokenField = string({ description: `A fine-grained token for ${repository}.` });
const tokenFields = object({ token: tokenField });
const github = defineProvider({
  name: "GitHub",
  hosts: ["api.github.com", "github.com", "raw.githubusercontent.com"],
  auth: {
    token: secrets({
      label: "Fine-grained personal access token",
      guide: `Create it at https://github.com/settings/personal-access-tokens for ${repository} only, with the Contents (read) and Webhooks (read and write) repository permissions.`,
      fields: tokenFields,
    }),
  },
});

const requirements = { app: { accounts: { github } } };
type Context = WebhookContext<typeof requirements, "app">;

const status = { noContent: 204, unauthorized: 401, notFound: 404 } as const;
const hexRadix = 16;
const signatureHeader = /^sha256=(?<digest>(?:[0-9a-f]{2}){32})$/u;

const url = string();
const HookConfig = object({ url: url.optional() });
const Hook = object({ id: number(), config: HookConfig });
const Hooks = array(Hook);
const path = string();
const Paths = array(path).default([]);
const Commit = object({ added: Paths, modified: Paths, removed: Paths });
const Commits = array(Commit).default([]);
const Push = object({
  ref: string(),
  forced: boolean().default(false),
  size: number().optional(),
  commits: Commits,
});
const Tip = object({ sha: string() });
const NoConfig = object({});
const HookState = object({ hookId: number() });

/**
 * Headers for GitHub's REST API with the linked token.
 * @param ctx - The webhook context holding the GitHub account.
 * @returns Request headers.
 */
const githubHeaders = (ctx: Context) => ({
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${ctx.app.accounts.github.fields.token}`,
  "X-GitHub-Api-Version": "2022-11-28",
});

/**
 * Whether a push touched the skills. A push without commit details (such as a
 * force push) counts as a change.
 * @param push - The push event's commits.
 * @param push.commits - Paths each commit added, modified or removed.
 * @param push.forced - Rewrites can remove changes absent from the new history.
 * @param push.size - Total before GitHub truncates the commit list.
 * @returns True when the skills may have changed.
 */
const changesSkills = ({ commits, forced, size }: Infer<typeof Push>) => {
  const commitLimit = 2048;
  return (
    forced ||
    commits.length === 0 ||
    commits.length >= commitLimit ||
    (size !== undefined && size > commits.length) ||
    commits.some((commit) =>
      Object.values(commit).some((paths) =>
        paths.some((changed) => changed.startsWith(`${skillsPath}/`)),
      ),
    )
  );
};

/**
 * Check GitHub's `X-Hub-Signature-256` against the raw body. `verify` compares
 * the HMAC in constant time.
 * @param secret - The webhook's signing secret.
 * @param body - The raw request body.
 * @param header - The `X-Hub-Signature-256` header.
 * @returns True when GitHub signed this body.
 */
const signed = async (secret: string, body: Uint8Array<ArrayBuffer>, header: string) => {
  const digest = signatureHeader.exec(header)?.groups?.digest;
  if (digest === undefined) {
    return false;
  }
  const secretBytes = new TextEncoder().encode(secret);
  const algorithm = { name: "HMAC", hash: "SHA-256" };
  const key = await crypto.subtle.importKey("raw", secretBytes, algorithm, false, ["verify"]);
  const pairs = digest.match(/../gu) ?? [];
  const signature = Uint8Array.from(pairs, (pair) => Number.parseInt(pair, hexRadix));
  return crypto.subtle.verify("HMAC", key, signature, body);
};

// Cache the live tip even when deliveries arrive out of order.
const refreshTip = async (ctx: Context) => {
  const response = await ctx.fetch(`${api}/commits/${branch}`, {
    headers: githubHeaders(ctx),
    signal: ctx.signal,
  });
  const tip = await decodeJson(response, Tip);
  if (!/^[a-f0-9]{40}$/u.test(tip.sha)) {
    throw new Error("GitHub returned an invalid commit SHA");
  }
  // Bound staleness after a missed delivery or overlapping refreshes.
  await ctx.cache.write([{ key: pushedCommit, value: tip.sha }], "5 minutes");
};

const pageSize = 100;
const findHook = async (
  ctx: Context,
  callbackUrl: string,
  page = 1,
): Promise<number | undefined> => {
  const listed = await ctx.fetch(`${hooksUrl}?per_page=${pageSize}&page=${page}`, {
    headers: githubHeaders(ctx),
    signal: ctx.signal,
  });
  const hooks = await decodeJson(listed, Hooks);
  const match = hooks.find((hook) => hook.config.url === callbackUrl);
  return match || hooks.length < pageSize ? match?.id : findHook(ctx, callbackUrl, page + 1);
};

const push = {
  account: { app: "github" },
  config: NoConfig,
  state: HookState,
  register: async (ctx, { callbackUrl, secret }) => {
    const headers = githubHeaders(ctx);
    const existing = await findHook(ctx, callbackUrl);
    const config = { url: callbackUrl, content_type: "json", secret, insecure_ssl: "0" };
    const body = JSON.stringify({ name: "web", active: true, events: ["push"], config });
    const saved = await ctx.fetch(existing === undefined ? hooksUrl : `${hooksUrl}/${existing}`, {
      method: existing === undefined ? "POST" : "PATCH",
      headers: { ...headers, "Content-Type": "application/json" },
      body,
      signal: ctx.signal,
    });
    const hook = await decodeJson(saved, Hook);
    return { hookId: hook.id };
  },
  unregister: async (ctx, { state }) => {
    if (!state) {
      return;
    }
    const response = await ctx.fetch(`${hooksUrl}/${state.hookId}`, {
      method: "DELETE",
      headers: githubHeaders(ctx),
      signal: ctx.signal,
    });
    if (!response.ok && response.status !== status.notFound) {
      throw new Error(`GitHub refused to delete webhook ${state.hookId}: HTTP ${response.status}`);
    }
  },
  handle: async (ctx, { request, secret }) => {
    const body = new Uint8Array(await request.arrayBuffer());
    const signature = request.headers.get("x-hub-signature-256") ?? "";
    if (!(await signed(secret, body, signature))) {
      return new Response("Invalid signature", { status: status.unauthorized });
    }
    if (request.headers.get("x-github-event") !== "push") {
      return new Response(undefined, { status: status.noContent });
    }
    const event = Push.parse(JSON.parse(new TextDecoder().decode(body)));
    if (event.ref === `refs/heads/${branch}` && changesSkills(event)) {
      // Push events can be replayed out of order. Resolve the current branch.
      await refreshTip(ctx);
    }
    return new Response(undefined, { status: status.noContent });
  },
} satisfies Webhook<Context, typeof NoConfig, typeof HookState>;

// Skills only: no tools, and no packaged skills beside the repository's.
export default defineApp(requirements, (ctx) =>
  Promise.resolve({
    skills: [],
    dynamicSkills: dynamicSkills({
      list: async () => {
        const commit = await ctx.cache.read(pushedCommit, string());
        return githubSkills({
          repo: repository,
          path: skillsPath,
          ref: commit ?? branch,
          account: ctx.app.accounts.github,
          token: ctx.app.accounts.github.fields.token,
          fetch: ctx.fetch,
          signal: ctx.signal,
          cache: ctx.cache,
        });
      },
    }),
    webhooks: { push },
  }),
);
