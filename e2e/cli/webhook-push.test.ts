import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, API_URL, WRITE_TOKEN } from "./helpers";

const internalUrl = API_URL.replace(/\/api\/?$/, "").replace(/\/$/, "");

function reportPush(body: string, token = process.env.JJHUB_REPO_HOST_AUTH_TOKEN ?? process.env.REPO_HOST_AUTH_TOKEN) {
  if (!token?.trim()) {
    throw new Error("Set JJHUB_REPO_HOST_AUTH_TOKEN for the test server and CLI suite");
  }
  return fetch(`${internalUrl}/internal/repo-host/push-events`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body,
  });
}

describe("CLI: Webhook Push Event Dispatch", () => {
  const repoName = uniqueName("cli-webhook-push");
  const repoSlug = `${OWNER}/${repoName}`;
  const pushEvent = JSON.stringify({
    owner: OWNER,
    repo: repoName,
    ref_name: "refs/heads/main",
    pusher_id: 1,
    pusher_login: OWNER,
  });
  let hookID = 0;

  test("setup: create repo for push webhook tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI webhook push e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub webhook create subscribes to push events", async () => {
    const result = await cli(
      [
        "webhook", "create",
        "--url", "https://127.0.0.1/cli-push-hook",
        "--events", "push",
        "--active",
      ],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ id: number; events: string[] }>(result);
    expect(typeof body.id).toBe("number");
    expect(body.events).toContain("push");
    hookID = body.id;
  });

  test("an authenticated repository administrator cannot report a push with a user token", async () => {
    const result = await reportPush(pushEvent, WRITE_TOKEN);
    expect(result.status).toBe(401);
  });

  test("internal push-events endpoint creates delivery for push events", async () => {
    const pushEventRes = await reportPush(pushEvent);
    expect(pushEventRes.status).toBe(204);

    // Verify delivery via CLI
    const deliveryResult = await cli(
      ["webhook", "deliveries", String(hookID)],
      { repo: repoSlug, json: true },
    );

    const deliveries = jsonParse<Array<{ event_type: string }>>(deliveryResult);
    expect(Array.isArray(deliveries)).toBe(true);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      event_type: "push", webhook_id: hookID, status: "pending",
      payload: {
        action: "pushed", ref: "refs/heads/main",
        repository: { full_name: repoSlug },
        sender: { id: 1, login: OWNER },
      },
    });
  });

  test("push event dispatch returns 404 for non-existent repo", async () => {
    const pushEventRes = await reportPush(JSON.stringify({
      owner: "nonexistent",
      repo: "nonexistent-repo",
      ref_name: "refs/heads/main",
      pusher_id: 1,
      pusher_login: "alice",
    }));

    expect(pushEventRes.status).toBe(404);
  });

  test("push event dispatch returns 400 for invalid JSON", async () => {
    const pushEventRes = await reportPush("{invalid json");

    expect(pushEventRes.status).toBe(400);
  });

  test("cleanup: delete webhook", async () => {
    const result = await cli(
      ["webhook", "delete", String(hookID)],
      { repo: repoSlug, json: true },
    );
    expect(result.exitCode).toBe(0);
  });
});
