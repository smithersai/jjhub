import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER } from "./helpers";

describe("CLI: Webhook Event Dispatch", () => {
  const repoName = uniqueName("cli-webhook-dispatch");
  const repoSlug = `${OWNER}/${repoName}`;
  let hookID = 0;
  let issueNumber = 0;

  test("setup: create repo for webhook dispatch tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI webhook dispatch e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub webhook create creates a webhook for issues and issue_comment events", async () => {
    const result = await cli(
      [
        "webhook", "create",
        "--url", "https://127.0.0.1/cli-dispatch-hook",
        "--events", "issues",
        "--events", "issue_comment",
        "--active",
      ],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{
      id: number;
      url: string;
      events: string[];
      is_active: boolean;
    }>(result);
    expect(typeof body.id).toBe("number");
    expect(body.events).toEqual(["issues", "issue_comment"]);
    expect(body.is_active).toBe(true);
    hookID = body.id;
  });

  test("creating an issue triggers webhook dispatch", async () => {
    // Create an issue to trigger the 'issues' event
    const issueResult = await cli(
      ["issue", "create", "--title", "Webhook dispatch test issue"],
      { repo: repoSlug, json: true },
    );
    issueNumber = jsonParse<{ number: number }>(issueResult).number;
    expect(issueNumber).toBeGreaterThan(0);

    // Check delivery history via webhook deliveries command
    const deliveryResult = await cli(
      ["webhook", "deliveries", String(hookID)],
      { repo: repoSlug, json: true },
    );

    const deliveries = jsonParse<Array<{ event_type: string }>>(deliveryResult);
    expect(Array.isArray(deliveries)).toBe(true);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]).toMatchObject({
      event_type: "issues", webhook_id: hookID, status: "pending",
      payload: {
        action: "opened",
        issue: { number: issueNumber, title: "Webhook dispatch test issue", state: "open" },
        repository: { full_name: repoSlug },
        sender: { login: OWNER },
      },
    });
  });

  test("commenting and closing record separate events in delivery order", async () => {
    const options = { repo: repoSlug, json: true };
    const comment = jsonParse<{ id: number }>(await cli(
      ["issue", "comment", String(issueNumber), "--body", "Ready to close"], options,
    ));
    expect(comment.id).toBeGreaterThan(0);
    expect((await cli(["issue", "close", String(issueNumber)], options)).exitCode).toBe(0);
    const deliveries = jsonParse<unknown[]>(await cli(["webhook", "deliveries", String(hookID)], options));
    expect(deliveries).toHaveLength(3);
    expect(deliveries[0]).toMatchObject({
      event_type: "issues", payload: { action: "closed", issue: { number: issueNumber, state: "closed" } },
    });
    expect(deliveries[1]).toMatchObject({
      event_type: "issue_comment",
      payload: {
        action: "created", issue: { number: issueNumber },
        comment: { id: comment.id, body: "Ready to close" },
      },
    });
  });

  test("jjhub webhook view shows webhook details and deliveries", async () => {
    const result = await cli(
      ["webhook", "view", String(hookID)],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{
      hook: { id: number };
      deliveries: Array<{ event_type: string }>;
    }>(result);
    expect(body.hook.id).toBe(hookID);
    expect(Array.isArray(body.deliveries)).toBe(true);
    expect(body.deliveries.map(delivery => delivery.event_type)).toEqual(["issues", "issue_comment", "issues"]);
  });

  test("delivery history requires auth", async () => {
    const result = await cli(
      ["webhook", "deliveries", String(hookID)],
      { repo: repoSlug, json: true, token: "" },
    );

    expect(result.exitCode).not.toBe(0);
  });

  test("cleanup: delete webhook", async () => {
    const result = await cli(
      ["webhook", "delete", String(hookID)],
      { repo: repoSlug, json: true },
    );
    expect(result.exitCode).toBe(0);
  });
});
