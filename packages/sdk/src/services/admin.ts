import { Result } from "better-result";
import type { Sql } from "postgres";
import { countAdminWorkflowRuns, listAdminWorkflowRuns } from "../db/admin_workflows_sql";
import {
  addWhitelistEntry,
  approveWaitlistEntryByLowerEmail,
  countWaitlistEntries,
  listWaitlistEntries,
  listWhitelistEntries,
  removeWhitelistEntryQuery,
  upsertWaitlistEntry,
  type ListWaitlistEntriesRow,
  type ListWhitelistEntriesRow,
} from "../db/alpha_access_sql";
import { countRunners, listRunners } from "../db/runner_pool_sql";
import { countUsers, listUsers } from "../db/users_sql";
import { badRequest, internal, notFound } from "../lib/errors";
import { normalizeWhitelistIdentity } from "./auth";

type Page = { pageSize: string; pageOffset: string };
type FilteredPage = Page & { statusFilter: string };

function identity(type: string, value: string) {
  const normalized = normalizeWhitelistIdentity(type, value);
  if (!normalized || normalized.value.length > 255 || normalized.value.includes("\0")) return null;
  if (normalized.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized.value)) return null;
  return normalized;
}

function waitlistEntry(row: ListWaitlistEntriesRow) {
  return {
    id: Number(row.id), email: row.email, status: row.status, note: row.note, source: row.source,
    github_username: row.githubUsername, github_avatar_url: row.githubAvatarUrl,
    approved_by: row.approvedBy === null ? null : Number(row.approvedBy),
    approved_at: row.approvedAt, created_at: row.createdAt, updated_at: row.updatedAt,
  };
}

function whitelistEntry(row: ListWhitelistEntriesRow) {
  return {
    id: Number(row.id), identity_type: row.identityType, identity_value: row.identityValue,
    created_by: row.createdBy === null ? null : Number(row.createdBy),
    created_at: row.createdAt, updated_at: row.updatedAt,
  };
}

export class AdminService {
  constructor(private readonly sql: Sql) {}

  async listUsers(page: Page) {
    const rows = await listUsers(this.sql, page);
    const count = await countUsers(this.sql);
    return Result.ok({
      items: rows.map(row => ({
        id: Number(row.id), login: row.username, username: row.username, email: row.email,
        display_name: row.displayName, is_admin: row.isAdmin, active: row.isActive, created_at: row.createdAt,
      })),
      total: Number(count?.count ?? 0),
    });
  }

  async listRunners(page: FilteredPage) {
    const rows = await listRunners(this.sql, page);
    const count = await countRunners(this.sql, page);
    return Result.ok({
      items: rows.map(row => ({
        id: Number(row.id), name: row.name, status: row.status,
        last_heartbeat_at: row.lastHeartbeatAt, created_at: row.createdAt, updated_at: row.updatedAt,
      })),
      total: Number(count?.count ?? 0),
    });
  }

  async listWorkflowRuns(page: FilteredPage) {
    const rows = await listAdminWorkflowRuns(this.sql, page);
    const count = await countAdminWorkflowRuns(this.sql, page);
    return Result.ok({
      items: rows.map(row => ({
        id: Number(row.id), repository_id: Number(row.repositoryId),
        workflow_definition_id: Number(row.workflowDefinitionId),
        workflow_name: row.workflowName, workflow_path: row.workflowPath,
        status: row.status, trigger: row.triggerEvent, trigger_event: row.triggerEvent,
        trigger_ref: row.triggerRef, trigger_commit_sha: row.triggerCommitSha,
        started_at: row.startedAt, completed_at: row.completedAt,
        created_at: row.createdAt, updated_at: row.updatedAt,
      })),
      total: Number(count?.count ?? 0),
    });
  }

  async joinWaitlist(email: string, note: string, source: string) {
    const address = identity("email", email);
    if (!address || email.trim().length > 255) return Result.err(badRequest("invalid email"));
    if (source.length > 32 || source.includes("\0") || note.includes("\0")) {
      return Result.err(badRequest("invalid note or source"));
    }
    const row = await upsertWaitlistEntry(this.sql, {
      email: email.trim(), lowerEmail: address.lower, note, source: source || "unknown",
      githubUsername: "", githubAvatarUrl: "",
    });
    if (!row) return Result.err(internal("could not join waitlist"));
    // This route is public. Never return existing notes, profile data or approver details.
    return Result.ok({ email: row.email, status: row.status });
  }

  async listWaitlist(page: FilteredPage) {
    const rows = await listWaitlistEntries(this.sql, page);
    const count = await countWaitlistEntries(this.sql, page);
    return Result.ok({ items: rows.map(waitlistEntry), total: Number(count?.count ?? 0) });
  }

  async approveWaitlist(email: string, adminId: number) {
    const address = identity("email", email);
    if (!address) return Result.err(badRequest("invalid email"));
    const actor = String(adminId);
    const approved = await this.sql.begin(async tx => {
      const row = await approveWaitlistEntryByLowerEmail(tx, {
        approvedBy: actor, lowerEmail: address.lower,
      });
      if (!row) return null;
      const entry = await addWhitelistEntry(tx, {
        identityType: address.kind, identityValue: address.value,
        lowerIdentityValue: address.lower, createdBy: actor,
      });
      // A missing RETURNING row must roll back the waitlist update as well.
      if (!entry) throw internal("could not whitelist approved email");
      return row;
    });
    if (!approved) return Result.err(notFound("waitlist entry not found"));
    return Result.ok(waitlistEntry(approved));
  }

  async listWhitelist() {
    return Result.ok((await listWhitelistEntries(this.sql)).map(whitelistEntry));
  }

  async addWhitelist(type: string, value: string, adminId: number) {
    const entry = identity(type, value);
    if (!entry) return Result.err(badRequest("invalid whitelist identity"));
    const row = await addWhitelistEntry(this.sql, {
      identityType: entry.kind, identityValue: entry.value,
      lowerIdentityValue: entry.lower, createdBy: String(adminId),
    });
    if (!row) return Result.err(internal("could not whitelist identity"));
    return Result.ok(whitelistEntry(row));
  }

  async removeWhitelist(type: string, value: string) {
    const entry = identity(type, value);
    if (!entry) return Result.err(badRequest("invalid whitelist identity"));
    await this.sql.unsafe(removeWhitelistEntryQuery, [entry.kind, entry.lower]);
    return Result.ok(undefined);
  }
}
