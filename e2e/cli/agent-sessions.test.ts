import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, OWNER, READ_TOKEN } from "./helpers";

describe("CLI: Agent Sessions", () => {
  const repoName = uniqueName("cli-agent-sessions");
  const repoSlug = `${OWNER}/${repoName}`;
  let sessionID = "";

  test("setup: create repo for agent session tests", async () => {
    const result = await cli(
      ["repo", "create", repoName, "--description", "CLI agent sessions e2e"],
      { json: true },
    );
    const body = jsonParse<{ name: string }>(result);
    expect(body.name).toBe(repoName);
  });

  test("jjhub agent session list lists sessions (empty initially)", async () => {
    const result = await cli(
      ["agent", "session", "list"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toEqual([]);
  });

  test("jjhub agent session run creates a session and posts a message", async () => {
    const result = await cli(
      ["agent", "session", "run", "Hello from CLI e2e test", "--title", "CLI agent e2e"],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ id: string; status: string }>(result);
    expect(typeof body.id).toBe("string");
    expect(body.id.length).toBeGreaterThan(0);
    expect(body.status).toBe("active");
    sessionID = body.id;
  });

  test("jjhub agent session view shows the session", async () => {
    const result = await cli(
      ["agent", "session", "view", sessionID],
      { repo: repoSlug, json: true },
    );

    const body = jsonParse<{ id: string; status: string }>(result);
    expect(body.id).toBe(sessionID);
    expect(body).toMatchObject({ title: "CLI agent e2e", message_count: 1 });
  });

  test("jjhub agent session chat sends a follow-up message", async () => {
    const result = await cli(
      ["agent", "session", "chat", sessionID, "Follow-up message from CLI"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
  });

  test("jjhub agent session list includes created session", async () => {
    const result = await cli(
      ["agent", "session", "list"],
      { repo: repoSlug, json: true },
    );

    expect(result.exitCode).toBe(0);
    const body = JSON.parse(result.stdout) as Array<{ id: string }>;
    expect(body.some((s) => s.id === sessionID)).toBe(true);
    expect(body).toMatchObject([{ id: sessionID, message_count: 2 }]);
  });

  test("the prompt and follow-up persist in sequence order", async () => {
    const path = `/api/repos/${repoSlug}/agent/sessions/${sessionID}/messages`;
    const rows = jsonParse<unknown[]>(await cli(["api", path], { json: true }));
    expect(rows).toHaveLength(2);
    for (const [sequence, value] of ["Hello from CLI e2e test", "Follow-up message from CLI"].entries()) {
      expect(rows[sequence]).toMatchObject({
        session_id: sessionID, role: "user", sequence,
        parts: [{ part_index: 0, type: "text", content: { value } }],
      });
    }
    const page = await cli(["api", `${path}?page=2&per_page=1`], { json: true });
    expect(jsonParse(page)).toEqual([rows[1]]);
  });

  test("another repository cannot read or append to this session", async () => {
    const other = uniqueName("cli-agent-other");
    jsonParse(await cli(["repo", "create", other], { json: true }));
    const opts = { repo: `${OWNER}/${other}`, json: true };
    const view = await cli(["agent", "session", "view", sessionID], opts);
    expect(view.exitCode).not.toBe(0);
    const chat = await cli(["agent", "session", "chat", sessionID, "wrong repo"], opts);
    expect(chat.exitCode).not.toBe(0);
  });

  test("read-only access cannot append a message", async () => {
    const chat = await cli(["agent", "session", "chat", sessionID, "read only"], {
      repo: repoSlug, json: true, token: READ_TOKEN,
    });
    expect(chat.exitCode).not.toBe(0);
    const session = await cli(["agent", "session", "view", sessionID], { repo: repoSlug, json: true });
    expect(jsonParse(session)).toMatchObject({ message_count: 2 });
  });

  test("jjhub api raw DELETE removes the agent session", async () => {
    const result = await cli(
      ["api", `/api/repos/${OWNER}/${repoName}/agent/sessions/${sessionID}`, "--method", "DELETE"],
      { json: true },
    );
    expect(result.exitCode).toBe(0);
    expect(jsonParse(await cli(["agent", "session", "list"], { repo: repoSlug, json: true }))).toEqual([]);
  });

  test("deleted sessions reject transcript reads and late appends", async () => {
    const path = `/api/repos/${repoSlug}/agent/sessions/${sessionID}/messages`;
    expect((await cli(["api", path], { json: true })).exitCode).not.toBe(0);
    const late = await cli(["agent", "session", "chat", sessionID, "late"], { repo: repoSlug, json: true });
    expect(late.exitCode).not.toBe(0);
  });
});
