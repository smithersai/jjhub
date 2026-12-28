import { Result } from "better-result";
import type { Sql } from "postgres";
import {
  countAgentSessionsByRepo,
  createAgentMessageWithNextSequence,
  createAgentPart,
  createAgentSession,
  deleteAgentSession,
  getAgentSession,
  getAgentSessionWithMessageCount,
  listAgentMessagesWithParts,
  listAgentSessionsByRepoWithMessageCount,
  touchAgentSessionForAppend,
  type CreateAgentSessionRow,
  type GetAgentSessionWithMessageCountRow,
  type ListAgentMessagesWithPartsRow,
} from "../db/agent_sql";
import { type APIError, badRequest, forbidden, internal, notFound } from "../lib/errors";

type Page = { pageSize: string; pageOffset: string };
type MessagePart = { type: string; content: Record<string, unknown>; part_index: number };
type Message = { role: string; parts: MessagePart[] };

const roles = new Set(["user", "assistant", "system", "tool"]);
const partTypes = new Set(["text", "tool_call", "tool_result"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeMessage(body: unknown): Result<Message, APIError> {
  if (!isObject(body)) return Result.err(badRequest("invalid request body"));
  const role = typeof body.role === "string" ? body.role.trim() : "";
  if (!roles.has(role)) return Result.err(badRequest("invalid role"));
  if (!Array.isArray(body.parts) || body.parts.length === 0) {
    return Result.err(badRequest("parts are required"));
  }

  const parts: MessagePart[] = [];
  for (const part of body.parts) {
    if (!isObject(part) || typeof part.type !== "string" || !partTypes.has(part.type.trim())) {
      return Result.err(badRequest("invalid part type"));
    }
    const type = part.type.trim();
    if (part.content == null) return Result.err(badRequest("part content is required"));
    const content = type === "text" && typeof part.content === "string"
      ? { value: part.content }
      : part.content;
    if (!isObject(content)) return Result.err(badRequest(`part content must be an object for ${type}`));
    parts.push({ type, content, part_index: parts.length });
  }
  return Result.ok({ role, parts });
}

function sessionResponse(row: CreateAgentSessionRow | GetAgentSessionWithMessageCountRow) {
  return {
    id: row.id,
    repository_id: Number(row.repositoryId),
    user_id: Number(row.userId),
    workflow_run_id: row.workflowRunId === null ? null : Number(row.workflowRunId),
    title: row.title,
    status: row.status,
    started_at: row.startedAt,
    finished_at: row.finishedAt,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    message_count: "messageCount" in row ? Number(row.messageCount) : 0,
  };
}

function messageResponse(row: ListAgentMessagesWithPartsRow) {
  return {
    id: Number(row.id),
    session_id: row.sessionId,
    role: row.role,
    sequence: Number(row.sequence),
    parts: row.parts as MessagePart[],
    created_at: row.createdAt,
  };
}

// The route resolves repository access before passing the authorized ID here.
// Community Edition persists transcripts without dispatching model or VM work.
export class AgentService {
  constructor(private readonly sql: Sql) {}

  async createSession(repositoryId: string, userId: string, body: unknown) {
    if (!isObject(body) || (body.title !== undefined && typeof body.title !== "string")) {
      return Result.err(badRequest("invalid request body"));
    }
    const title = (body.title ?? "").trim();
    if ([...title].length > 255) return Result.err(badRequest("title must not exceed 255 characters"));
    const row = await createAgentSession(this.sql, {
      id: crypto.randomUUID(), repositoryId, userId, title, status: "active",
    });
    if (!row) throw internal("failed to create agent session");
    return Result.ok(sessionResponse(row));
  }

  async listSessions(repositoryId: string, page: Page) {
    const rows = await listAgentSessionsByRepoWithMessageCount(this.sql, { repositoryId, ...page });
    const count = await countAgentSessionsByRepo(this.sql, { repositoryId });
    return Result.ok({ items: rows.map(sessionResponse), total: Number(count?.count ?? 0) });
  }

  async getSession(repositoryId: string, id: string) {
    const row = await getAgentSessionWithMessageCount(this.sql, { id });
    if (!row || String(row.repositoryId) !== repositoryId) return Result.err(notFound("session not found"));
    return Result.ok(sessionResponse(row));
  }

  async deleteSession(repositoryId: string, id: string, userId: string) {
    const row = await getAgentSession(this.sql, { id });
    if (!row || String(row.repositoryId) !== repositoryId) return Result.err(notFound("session not found"));
    if (String(row.userId) !== userId) return Result.err(forbidden("only the session creator can delete it"));
    await deleteAgentSession(this.sql, { id, userId });
    return Result.ok(undefined);
  }

  async appendMessage(repositoryId: string, sessionId: string, body: unknown) {
    const input = normalizeMessage(body);
    if (input.isErr()) return Result.err(input.error);
    const { role, parts } = input.value;

    return this.sql.begin(async (tx) => {
      // Acquire the live session lock before the sequence query takes its snapshot.
      const session = await touchAgentSessionForAppend(tx, { id: sessionId, repositoryId });
      if (!session) return Result.err(notFound("session not found"));
      const row = await createAgentMessageWithNextSequence(tx, { sessionId, role });
      if (!row) throw internal("failed to append agent message");
      for (const part of parts) {
        const created = await createAgentPart(tx, {
          messageId: row.id,
          repositoryId: row.repositoryId,
          sessionId: row.sessionId,
          partIndex: String(part.part_index),
          partType: part.type,
          content: part.content,
        });
        if (!created) throw internal("failed to append agent message part");
      }
      return Result.ok(messageResponse({ ...row, parts }));
    });
  }

  async listMessages(repositoryId: string, sessionId: string, page: Page) {
    const row = await getAgentSession(this.sql, { id: sessionId });
    if (!row || String(row.repositoryId) !== repositoryId) return Result.err(notFound("session not found"));
    const messages = await listAgentMessagesWithParts(this.sql, { repositoryId, sessionId, ...page });
    return Result.ok(messages.map(messageResponse));
  }
}
