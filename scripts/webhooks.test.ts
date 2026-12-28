import { expect, test } from "bun:test";
import webhooks from "../apps/server/src/routes/webhooks";
import { dispatchWebhookEvent } from "../packages/sdk/src/services/webhook-worker";
import { createWebhookDeliveryQuery, listActiveWebhooksByRepoQuery } from "../packages/sdk/src/db/webhooks_sql";

test("repo-host checks its own bearer token before parsing or dispatching push events", async () => {
  const send = (authorization: string, body = "{") => webhooks.request("/internal/repo-host/push-events", {
    method: "POST", headers: { authorization, "content-type": "application/json" }, body,
  });
  const original = process.env.JJHUB_REPO_HOST_AUTH_TOKEN;
  const token = crypto.randomUUID();
  try {
    process.env.JJHUB_REPO_HOST_AUTH_TOKEN = "";
    expect((await send(`Bearer ${token}`)).status).toBe(401);
    process.env.JJHUB_REPO_HOST_AUTH_TOKEN = token;
    for (const header of ["", `token ${token}`, `Bearer ${crypto.randomUUID()}`]) {
      expect((await send(header)).status).toBe(401);
    }
    const auth = `Bearer ${token}`;
    expect((await send(auth)).status).toBe(400);
    const event = { owner: "alice", repo: "sample", pusher_id: 1, pusher_login: "alice", ref_name: "main" };
    for (const invalid of [null, [], {}, { ...event, ref_name: " " }, { ...event, pusher_id: 0 }, { ...event, after: [] }]) {
      expect((await send(auth, JSON.stringify(invalid))).status).toBe(400);
    }
  } finally {
    if (original === undefined) delete process.env.JJHUB_REPO_HOST_AUTH_TOKEN;
    else process.env.JJHUB_REPO_HOST_AUTH_TOKEN = original;
  }
});

test("dispatch queues one JSON object per matching active subscription and surfaces failed inserts", async () => {
  const writes: unknown[][] = [];
  let fail = false;
  const sql = {
    unsafe(query: string, args: unknown[]) {
      return { async values() {
        if (query === listActiveWebhooksByRepoQuery) {
          expect(args).toEqual(["17"]);
          return [["push"], ["issues"], ["*"], [], ["issues", "issue_comment"]]
            .map((events, i) => [String(i), "17", "", "", events, true]);
        }
        expect(query).toBe(createWebhookDeliveryQuery);
        writes.push(args);
        return fail ? [] : [[String(writes.length), ...args]];
      } };
    },
  } as unknown as Parameters<typeof dispatchWebhookEvent>[0];
  const payload = { action: "opened", issue: { number: 9 } };
  const result = await dispatchWebhookEvent(sql, "17", "issues", payload);
  expect(result.isOk() && result.value).toBe(4);
  expect(writes).toEqual(["1", "2", "3", "4"].map(id => [id, "issues", payload, "pending"]));
  fail = true;
  expect((await dispatchWebhookEvent(sql, "17", "issues", payload)).isErr()).toBe(true);
});
