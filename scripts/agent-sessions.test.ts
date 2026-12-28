import { expect, test } from "bun:test";
import agents from "../apps/server/src/routes/agents";
import { AgentService } from "../packages/sdk/src/services/agent";

const sessionId = "5438c4c0-0305-42d8-a0fd-5ef2b96c3703";
type AgentDb = ConstructorParameters<typeof AgentService>[0];

test("session and transcript endpoints require authentication before accessing the DB", async () => {
  const path = "/api/repos/owner/project/agent/sessions";
  for (const [method, suffix] of [
    ["GET", ""], ["POST", ""], ["GET", `/${sessionId}`], ["DELETE", `/${sessionId}`],
    ["GET", `/${sessionId}/messages`], ["POST", `/${sessionId}/messages`],
  ] as const) {
    const response = await agents.request(path + suffix, { method });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "authentication required" });
  }
});

test("invalid message parts fail before a transaction can create a partial message", async () => {
  const service = new AgentService({} as AgentDb);
  for (const badPart of [null, { type: "text", content: [] }, { type: "tool_call", content: "raw" }]) {
    const result = await service.appendMessage("17", sessionId, {
      role: "user", parts: [{ type: "text", content: "valid" }, badPart],
    });
    expect(result.isErr()).toBe(true);
    if (result.isErr()) expect(result.error.status).toBe(400);
  }
});

test("message and parts use one transaction and the live session's identifiers", async () => {
  const now = new Date();
  const queries: string[] = [];
  const transaction = {
    unsafe(query: string, params: unknown[]) {
      const name = query.split(" ")[2]!;
      queries.push(name);
      return {
        values: async () => {
          if (name === "TouchAgentSessionForAppend") {
            expect(params).toEqual([sessionId, "17"]);
            return [[sessionId]];
          }
          if (name === "CreateAgentMessageWithNextSequence") {
            expect(params).toEqual(["user", sessionId]);
            return [["12", sessionId, "17", "user", "3", now]];
          }
          expect(name).toBe("CreateAgentPart");
          const index = queries.length - 3;
          expect(params).toEqual([
            "12", "17", sessionId, String(index), index === 0 ? "text" : "tool_result",
            index === 0 ? { value: "hello" } : { output: "done" },
          ]);
          return [[String(30 + index), ...params, now]];
        },
      };
    },
  };
  const db = { begin: (run: (tx: typeof transaction) => unknown) => run(transaction) };
  const service = new AgentService(db as unknown as AgentDb);
  const message = await service.appendMessage("17", sessionId, {
    role: "user",
    parts: [{ type: "text", content: "hello" }, { type: "tool_result", content: { output: "done" } }],
  });
  expect(queries).toEqual([
    "TouchAgentSessionForAppend", "CreateAgentMessageWithNextSequence", "CreateAgentPart", "CreateAgentPart",
  ]);
  expect(message.isOk()).toBe(true);
  if (message.isOk()) {
    expect(message.value.sequence).toBe(3);
    expect(message.value.parts).toEqual([
      { type: "text", part_index: 0, content: { value: "hello" } },
      { type: "tool_result", part_index: 1, content: { output: "done" } },
    ]);
  }
});
