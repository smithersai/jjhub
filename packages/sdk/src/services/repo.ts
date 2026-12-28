import { Result } from "better-result";
import type { Sql } from "postgres";
import { parseSSHPublicKey } from "../lib/ssh-public-key";
import {
  createDeployKey,
  deleteDeployKey,
  getDeployKeyByID,
  listDeployKeysByRepo,
  type GetDeployKeyByIDRow,
} from "../db/deploy_keys_sql";
import { getRepoHostLocation } from "../db/repo_host_sql";

import {
  createRepo,
  createOrgRepo,
  createForkRepo,
  deleteRepo,
  getRepoByOwnerAndLowerName,
  getReadableForkParent,
  updateRepo,
  updateRepoTopics,
  archiveRepo,
  unarchiveRepo,
  transferRepoToUser,
  transferRepoToOrg,
  deleteCollaboratorsByRepo,
  deleteTeamReposByRepo,
  incrementRepoStars,
  decrementRepoStars,
  incrementRepoForks,
  isOrgOwnerForRepoUser,
  getHighestTeamPermissionForRepoUser,
  getCollaboratorPermissionForRepoUser,
} from "../db/repos_sql";
import {
  listRepoCollaborators,
  countRepoCollaborators,
  getRepoCollaborator,
  setRepoCollaborator,
  removeRepoCollaborator,
  getRepoLandingSettings,
  updateRepoLandingSettings,
  type GetRepoCollaboratorRow,
  type GetRepoLandingSettingsRow,
} from "../db/repo_settings_sql";
import {
  starRepo,
  unstarRepo,
  isRepoStarred,
  listRepoStargazers,
  countRepoStars,
  countRepoWatchers,
} from "../db/social_sql";
import {
  getUserByLowerUsername,
} from "../db/users_sql";
import {
  getOrgByLowerName,
  getOrgMember,
} from "../db/orgs_sql";

import {
  type APIError,
  notFound,
  badRequest,
  internal,
  conflict,
  forbidden,
  unauthorized,
  validationFailed,
} from "../lib/errors";

// ---------------------------------------------------------------------------
// Constants — match Go's repo.go
// ---------------------------------------------------------------------------

const REPO_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const REPO_TOPIC_REGEX = /^[a-z0-9][a-z0-9-]{0,34}$/;

const RESERVED_REPO_NAMES = new Set([
  "agent",
  "bookmarks",
  "changes",
  "commits",
  "contributors",
  "issues",
  "labels",
  "landings",
  "milestones",
  "operations",
  "pulls",
  "settings",
  "stargazers",
  "watchers",
  "workflows",
]);

const DEFAULT_SHARD = "jjhub-repo-host-0";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UpdateRepoRequest {
  name?: string;
  description?: string;
  private?: boolean;
  default_bookmark?: string;
  topics?: string[];
}

/** Minimal actor info passed from routes. */
export interface RepoActor {
  id: number;
  username: string;
  isAdmin: boolean;
}

function deployKeyResponse(key: GetDeployKeyByIDRow) {
  return {
    id: Number(key.id),
    title: key.title,
    key: key.publicKey,
    fingerprint: key.keyFingerprint,
    read_only: key.readOnly,
    created_at: key.createdAt instanceof Date ? key.createdAt.toISOString() : String(key.createdAt),
  };
}

type DeployKey = ReturnType<typeof deployKeyResponse>;

// ---------------------------------------------------------------------------
// Permission rank helper — matches Go's highestRepoPermission
// ---------------------------------------------------------------------------

function repoPermissionRank(perm: string): number {
  switch (perm.toLowerCase().trim()) {
    case "admin":
      return 3;
    case "write":
      return 2;
    case "read":
      return 1;
    default:
      return 0;
  }
}

function highestRepoPermission(...perms: string[]): string {
  let best = "";
  for (const p of perms) {
    if (repoPermissionRank(p) > repoPermissionRank(best)) {
      best = p.toLowerCase().trim();
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Unique violation helper
// ---------------------------------------------------------------------------

function isUniqueViolation(err: unknown): boolean {
  if (!err) return false;
  const msg = String(err).toLowerCase();
  return (
    msg.includes("duplicate key") ||
    msg.includes("unique") ||
    msg.includes("23505")
  );
}

// ---------------------------------------------------------------------------
// Validation — matches Go's validateRepoName / normalizeTopics
// ---------------------------------------------------------------------------

function validateRepoName(name: string): APIError | null {
  const invalidNameErr = validationFailed({
    resource: "Repository",
    field: "name",
    code: "invalid",
  });

  if (name === "") {
    return validationFailed({
      resource: "Repository",
      field: "name",
      code: "missing_field",
    });
  }
  if (name.length > 100) {
    return invalidNameErr;
  }
  if (!REPO_NAME_REGEX.test(name)) {
    return invalidNameErr;
  }
  if (name.toLowerCase().endsWith(".git")) {
    return invalidNameErr;
  }
  if (RESERVED_REPO_NAMES.has(name.toLowerCase())) {
    return invalidNameErr;
  }
  return null;
}

function normalizeTopics(
  topics: string[]
): Result<string[], APIError> {
  if (topics.length === 0) {
    return Result.ok([]);
  }

  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const topic of topics) {
    const candidate = topic.trim().toLowerCase();
    if (!REPO_TOPIC_REGEX.test(candidate)) {
      return Result.err(
        validationFailed({
          resource: "Repository",
          field: "topics",
          code: "invalid",
        })
      );
    }
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    normalized.push(candidate);
  }

  return Result.ok(normalized);
}

function normalizeDefaultBookmark(name: string): string {
  const trimmed = name.trim();
  return trimmed === "" ? "main" : trimmed;
}

// ---------------------------------------------------------------------------
// RepoService — matches Go's RepoService
// ---------------------------------------------------------------------------

export class RepoService {
  private readonly activeShard: string;

  constructor(
    private readonly sql: Sql,
    activeShard?: string
  ) {
    this.activeShard = activeShard || DEFAULT_SHARD;
  }

  // ---- Create ----

  async createRepo(
    actor: RepoActor,
    name: string,
    description: string,
    isPublic: boolean,
    defaultBookmark: string,
    _autoInit: boolean
  ): Promise<Result<RepoRow, APIError>> {
    name = name.trim();
    defaultBookmark = normalizeDefaultBookmark(defaultBookmark);

    const nameErr = validateRepoName(name);
    if (nameErr) return Result.err(nameErr);

    try {
      const repo = await createRepo(this.sql, {
        userId: String(actor.id),
        name,
        lowerName: name.toLowerCase(),
        description,
        shardId: this.activeShard,
        isPublic,
        defaultBookmark,
      });
      if (!repo) {
        return Result.err(internal("failed to create repository"));
      }
      return Result.ok(repo);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return Result.err(
          conflict(`repository '${name}' already exists`)
        );
      }
      return Result.err(internal("failed to create repository"));
    }
  }

  async createOrgRepo(
    actor: RepoActor,
    orgName: string,
    name: string,
    description: string,
    isPublic: boolean,
    defaultBookmark: string,
    _autoInit: boolean
  ): Promise<Result<RepoRow, APIError>> {
    name = name.trim();
    defaultBookmark = normalizeDefaultBookmark(defaultBookmark);

    const nameErr = validateRepoName(name);
    if (nameErr) return Result.err(nameErr);

    const org = await this.resolveOwnedOrg(actor, orgName);
    if (Result.isError(org)) return Result.err(org.error);

    try {
      const repo = await createOrgRepo(this.sql, {
        orgId: org.value.id,
        name,
        lowerName: name.toLowerCase(),
        description,
        shardId: this.activeShard,
        isPublic,
        defaultBookmark,
      });
      if (!repo) {
        return Result.err(internal("failed to create repository"));
      }
      return Result.ok(repo);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return Result.err(
          conflict(`repository '${name}' already exists`)
        );
      }
      return Result.err(internal("failed to create repository"));
    }
  }

  // ---- Get ----

  async getRepo(
    viewer: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoDetail, APIError>> {
    const result = await this.resolveReadableRepo(viewer, owner, repo);
    if (Result.isError(result) || !result.value.forkId) return result;

    // The source may have been renamed, transferred or made private since the fork.
    const parent = await getReadableForkParent(this.sql, {
      forkId: result.value.forkId,
      viewerId: String(viewer?.id ?? 0),
    });
    return Result.ok({ ...result.value, parent });
  }

  async getWritableRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) return Result.err(unauthorized("authentication required"));
    const repository = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repository)) return repository;

    const access = await this.repoPermissionForUser(repository.value, actor.id);
    if (Result.isError(access)) return Result.err(access.error);
    const { permission, isOwner } = access.value;
    if (!isOwner && permission !== "write" && permission !== "admin") {
      return Result.err(forbidden("permission denied"));
    }
    return repository;
  }

  // ---- Deploy keys ----

  async getAdminRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) return Result.err(unauthorized("authentication required"));
    const repository = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repository)) return repository;
    const access = await this.canAdminRepo(repository.value, actor.id);
    if (Result.isError(access)) return Result.err(access.error);
    if (!access.value) return Result.err(forbidden("repository admin permission required"));
    return repository;
  }

  async listDeployKeys(
    actor: RepoActor | null, owner: string, repo: string
  ): Promise<Result<DeployKey[], APIError>> {
    const repository = await this.getAdminRepo(actor, owner, repo);
    if (repository.isErr()) return Result.err(repository.error);
    const rows = await listDeployKeysByRepo(this.sql, { repositoryId: repository.value.id });
    return Result.ok(rows.map(deployKeyResponse));
  }

  async getDeployKey(
    actor: RepoActor | null, owner: string, repo: string, id: number
  ): Promise<Result<DeployKey, APIError>> {
    const repository = await this.getAdminRepo(actor, owner, repo);
    if (repository.isErr()) return Result.err(repository.error);
    if (!Number.isSafeInteger(id) || id <= 0) return Result.err(badRequest("invalid deploy key id"));
    const key = await getDeployKeyByID(this.sql, { id: String(id) });
    if (!key || key.repositoryId !== repository.value.id) {
      return Result.err(notFound("deploy key not found"));
    }
    return Result.ok(deployKeyResponse(key));
  }

  async createDeployKey(
    actor: RepoActor | null, owner: string, repo: string,
    input: { title: string; key: string; read_only?: boolean },
  ): Promise<Result<DeployKey, APIError>> {
    const repository = await this.getAdminRepo(actor, owner, repo);
    if (repository.isErr()) return Result.err(repository.error);
    const title = typeof input?.title === "string" ? input.title.trim() : "";
    if (!title || typeof input?.key !== "string" || !input.key.trim()) {
      return Result.err(badRequest("title and key are required"));
    }
    if (title.length > 255 || title.includes("\0")) {
      return Result.err(validationFailed({ resource: "DeployKey", field: "title", code: "invalid" }));
    }
    if (input.read_only !== undefined && typeof input.read_only !== "boolean") {
      return Result.err(validationFailed({ resource: "DeployKey", field: "read_only", code: "invalid" }));
    }
    let parsed;
    try {
      parsed = parseSSHPublicKey(input.key);
    } catch {
      return Result.err(validationFailed({ resource: "DeployKey", field: "key", code: "invalid" }));
    }

    try {
      const row = await createDeployKey(this.sql, {
        repositoryId: repository.value.id,
        title,
        keyFingerprint: parsed.fingerprint,
        publicKey: parsed.canonicalKey,
        readOnly: input.read_only ?? true,
      });
      if (!row) return Result.err(internal("failed to create deploy key"));
      return Result.ok(deployKeyResponse(row));
    } catch (err) {
      if (isUniqueViolation(err)) return Result.err(conflict("deploy key already registered"));
      return Result.err(internal("failed to create deploy key"));
    }
  }

  async deleteDeployKey(
    actor: RepoActor | null, owner: string, repo: string, id: number
  ): Promise<Result<void, APIError>> {
    const key = await this.getDeployKey(actor, owner, repo, id);
    if (key.isErr()) return Result.err(key.error);
    await deleteDeployKey(this.sql, { id: String(id) });
    return Result.ok(undefined);
  }

  async getReadableRepoLocation(viewer: RepoActor | null, owner: string, repo: string) {
    const repository = await this.resolveReadableRepo(viewer, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    // Both path components come from the authorized row, preserving canonical case.
    const { id, userId: ownerId, orgId, name } = repository.value;
    const location = await getRepoHostLocation(this.sql, { id, ownerId, orgId, name });
    if (!location) return Result.err(notFound("repository not found"));
    return Result.ok(location);
  }

  // ---- Topics ----

  async getRepoTopics(
    viewer: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<string[], APIError>> {
    const repoResult = await this.resolveReadableRepo(viewer, owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;
    return Result.ok(repository.topics ?? []);
  }

  async replaceRepoTopics(
    actor: RepoActor | null,
    owner: string,
    repo: string,
    topics: string[]
  ): Promise<Result<string[], APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const topicsResult = normalizeTopics(topics);
    if (Result.isError(topicsResult)) return topicsResult;
    const normalizedTopics = topicsResult.value;

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;

    const canAdmin = await this.canAdminRepo(repository, actor.id);
    if (Result.isError(canAdmin)) return Result.err(canAdmin.error);
    if (!canAdmin.value) {
      return Result.err(forbidden("permission denied"));
    }

    const updated = await updateRepoTopics(this.sql, {
      id: repository.id,
      topics: normalizedTopics,
    });
    if (!updated) {
      return Result.err(internal("failed to update repository topics"));
    }

    return Result.ok(updated.topics ?? []);
  }

  // ---- Update ----

  async updateRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string,
    req: UpdateRepoRequest
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    // Validate name if provided
    if (req.name !== undefined) {
      const trimmedName = req.name.trim();
      const nameErr = validateRepoName(trimmedName);
      if (nameErr) return Result.err(nameErr);
    }

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return repoResult;
    const repository = repoResult.value;

    const canAdmin = await this.canAdminRepo(repository, actor.id);
    if (Result.isError(canAdmin)) return Result.err(canAdmin.error);
    if (!canAdmin.value) {
      return Result.err(forbidden("permission denied"));
    }

    const name = req.name?.trim() ?? repository.name;
    const lowerName = name.toLowerCase();

    let description = repository.description;
    if (req.description !== undefined) {
      description = req.description;
    }

    let isPublic = repository.isPublic;
    if (req.private !== undefined) {
      isPublic = !req.private;
    }

    let defaultBookmark = repository.defaultBookmark;
    if (req.default_bookmark !== undefined) {
      defaultBookmark = req.default_bookmark.trim();
      if (defaultBookmark === "") {
        return Result.err(
          validationFailed({
            resource: "Repository",
            field: "default_bookmark",
            code: "invalid",
          })
        );
      }
    }

    let topics = repository.topics;
    if (req.topics !== undefined) {
      topics = req.topics;
    }

    try {
      const updated = await updateRepo(this.sql, {
        id: repository.id,
        name,
        lowerName,
        description,
        isPublic,
        defaultBookmark,
        topics,
      });
      if (!updated) {
        return Result.err(internal("failed to update repository"));
      }
      return Result.ok(updated);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return Result.err(conflict("repository name already exists"));
      }
      return Result.err(internal("failed to update repository"));
    }
  }

  // ---- Delete ----

  async deleteRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<void, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;

    const canOwn = await this.canOwnRepo(repository, actor.id);
    if (Result.isError(canOwn)) return Result.err(canOwn.error);
    if (!canOwn.value) {
      return Result.err(forbidden("permission denied"));
    }

    await deleteRepo(this.sql, { id: repository.id });
    return Result.ok(undefined);
  }

  // ---- Archive / Unarchive ----

  async archiveRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return repoResult;
    const repository = repoResult.value;

    const canAdmin = await this.canAdminRepo(repository, actor.id);
    if (Result.isError(canAdmin)) return Result.err(canAdmin.error);
    if (!canAdmin.value) {
      return Result.err(forbidden("permission denied"));
    }

    if (repository.isArchived) {
      return Result.ok(repository);
    }

    const updated = await archiveRepo(this.sql, { id: repository.id });
    if (!updated) {
      return Result.err(internal("failed to archive repository"));
    }
    return Result.ok(updated);
  }

  async unarchiveRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return repoResult;
    const repository = repoResult.value;

    const canAdmin = await this.canAdminRepo(repository, actor.id);
    if (Result.isError(canAdmin)) return Result.err(canAdmin.error);
    if (!canAdmin.value) {
      return Result.err(forbidden("permission denied"));
    }

    if (!repository.isArchived) {
      return Result.ok(repository);
    }

    const updated = await unarchiveRepo(this.sql, { id: repository.id });
    if (!updated) {
      return Result.err(internal("failed to unarchive repository"));
    }
    return Result.ok(updated);
  }

  // ---- Stars ----

  async starRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<void, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const repoResult = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;

    const starred = await isRepoStarred(this.sql, {
      userId: String(actor.id),
      repositoryId: repository.id,
    });
    if (starred?.exists) {
      return Result.ok(undefined);
    }

    try {
      await starRepo(this.sql, {
        userId: String(actor.id),
        repositoryId: repository.id,
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        return Result.ok(undefined);
      }
      return Result.err(internal("failed to star repository"));
    }

    await incrementRepoStars(this.sql, { id: repository.id });
    return Result.ok(undefined);
  }

  async unstarRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<void, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const repoResult = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;

    const starred = await isRepoStarred(this.sql, {
      userId: String(actor.id),
      repositoryId: repository.id,
    });
    if (!starred?.exists) {
      return Result.ok(undefined);
    }

    await unstarRepo(this.sql, {
      userId: String(actor.id),
      repositoryId: repository.id,
    });

    await decrementRepoStars(this.sql, { id: repository.id });
    return Result.ok(undefined);
  }

  async listRepoStargazers(
    viewer: RepoActor | null,
    owner: string,
    repo: string,
    page: number,
    perPage: number
  ): Promise<
    Result<{ users: StargazerRow[]; total: number }, APIError>
  > {
    const repoResult = await this.resolveReadableRepo(viewer, owner, repo);
    if (Result.isError(repoResult)) return Result.err(repoResult.error);
    const repository = repoResult.value;

    const p = normalizePagination(page, perPage);
    const offset = (p.page - 1) * p.perPage;

    const totalRow = await countRepoStars(this.sql, {
      repositoryId: repository.id,
    });
    const total = totalRow ? Number(totalRow.count) : 0;

    const users = await listRepoStargazers(this.sql, {
      repositoryId: repository.id,
      pageSize: String(p.perPage),
      pageOffset: String(offset),
    });

    return Result.ok({ users, total });
  }

  // ---- Transfer ----

  async transferRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string,
    newOwner: string
  ): Promise<Result<RepoRow, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    newOwner = newOwner.trim();
    if (newOwner === "") {
      return Result.err(
        validationFailed({
          resource: "Repository",
          field: "new_owner",
          code: "missing_field",
        })
      );
    }

    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return repoResult;
    const repository = repoResult.value;

    const canOwn = await this.canOwnRepo(repository, actor.id);
    if (Result.isError(canOwn)) return Result.err(canOwn.error);
    if (!canOwn.value) {
      return Result.err(forbidden("permission denied"));
    }

    const lowerNewOwner = newOwner.toLowerCase();
    const lowerCurrentOwner = owner.trim().toLowerCase();
    if (lowerNewOwner === lowerCurrentOwner) {
      return Result.err(
        validationFailed({
          resource: "Repository",
          field: "new_owner",
          code: "invalid",
        })
      );
    }

    const targetUser = await getUserByLowerUsername(this.sql, {
      lowerUsername: lowerNewOwner,
    });
    const targetOrg = targetUser
      ? null
      : await getOrgByLowerName(this.sql, { lowerName: lowerNewOwner });
    const target = targetUser ?? targetOrg;
    if (!target) {
      return Result.err(notFound(`user or organization '${newOwner}' not found`));
    }

    if (targetOrg) {
      const member = await getOrgMember(this.sql, {
        organizationId: targetOrg.id,
        userId: String(actor.id),
      });
      if (member?.role.trim().toLowerCase() !== "owner") {
        return Result.err(forbidden("must be an owner of the target organization"));
      }
    }

    // The public path is shared by user and organization repositories, while
    // their database uniqueness constraints are separate.
    const existing = await getRepoByOwnerAndLowerName(this.sql, {
      owner: lowerNewOwner,
      lowerName: repository.lowerName,
    });
    const kind = targetUser ? "user" : "organization";
    const duplicate = `${kind} '${newOwner}' already has a repository named '${repository.name}'`;
    if (existing) return Result.err(conflict(duplicate));

    try {
      // A conflicting name must leave the current owner and all grants intact.
      const updated = await this.sql.begin(async (tx) => {
        const moved = targetUser
          ? await transferRepoToUser(tx, { newUserId: target.id, id: repository.id })
          : await transferRepoToOrg(tx, { newOrgId: target.id, id: repository.id });
        if (!moved) throw internal("failed to transfer repository");
        await deleteCollaboratorsByRepo(tx, { repositoryId: repository.id });
        await deleteTeamReposByRepo(tx, { repositoryId: repository.id });
        return moved;
      });
      return Result.ok(updated);
    } catch (err) {
      if (isUniqueViolation(err)) return Result.err(conflict(duplicate));
      return Result.err(internal("failed to transfer repository"));
    }
  }

  // ---- Fork ----

  async forkRepo(
    actor: RepoActor | null,
    owner: string,
    repo: string,
    nameOverride: string,
    descriptionOverride: string,
    organization?: string
  ): Promise<Result<RepoDetail & { owner: string }, APIError>> {
    if (!actor) {
      return Result.err(unauthorized("authentication required"));
    }

    const sourceResult = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(sourceResult)) return Result.err(sourceResult.error);
    const sourceRepo = sourceResult.value;

    let forkName = nameOverride.trim();
    if (forkName === "") {
      forkName = sourceRepo.name;
    }
    const nameErr = validateRepoName(forkName);
    if (nameErr) return Result.err(nameErr);

    let forkDescription = sourceRepo.description;
    if (descriptionOverride.trim() !== "") {
      forkDescription = descriptionOverride;
    }

    let org: { id: string; name: string } | null = null;
    if (organization !== undefined) {
      const destination = await this.resolveOwnedOrg(actor, organization);
      if (Result.isError(destination)) return Result.err(destination.error);
      org = destination.value;
    }

    try {
      const forked = await this.sql.begin(async (tx) => {
        const created = await createForkRepo(tx, {
          userId: org ? null : String(actor.id),
          orgId: org?.id ?? null,
          name: forkName,
          lowerName: forkName.toLowerCase(),
          description: forkDescription,
          shardId: this.activeShard,
          isPublic: sourceRepo.isPublic,
          defaultBookmark: sourceRepo.defaultBookmark,
          forkId: sourceRepo.id,
        });
        if (!created) throw internal("failed to create fork");
        await incrementRepoForks(tx, { id: sourceRepo.id });
        const parent = await getReadableForkParent(tx, {
          forkId: sourceRepo.id,
          viewerId: String(actor.id),
        });
        return { ...created, owner: org?.name ?? actor.username, parent };
      });
      return Result.ok(forked);
    } catch (err) {
      if (isUniqueViolation(err)) {
        return Result.err(
          conflict(`repository '${forkName}' already exists`)
        );
      }
      return Result.err(internal("failed to create fork"));
    }
  }

  // ---- Direct collaborator grants ----

  async listCollaborators(
    actor: RepoActor, owner: string, repo: string, offset: number, limit: number
  ): Promise<Result<{ users: GetRepoCollaboratorRow[]; total: number }, APIError>> {
    const repository = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    const repositoryId = repository.value.id;
    const users = await listRepoCollaborators(this.sql, {
      repositoryId, pageSize: String(limit), pageOffset: String(offset),
    });
    const count = await countRepoCollaborators(this.sql, { repositoryId });
    return Result.ok({ users, total: Number(count?.total ?? 0) });
  }

  async getCollaborator(
    actor: RepoActor, owner: string, repo: string, username: string
  ): Promise<Result<GetRepoCollaboratorRow, APIError>> {
    const repository = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    const grant = await getRepoCollaborator(this.sql, {
      repositoryId: repository.value.id, lowerUsername: username.trim().toLowerCase(),
    });
    if (!grant) return Result.err(notFound("collaborator not found"));
    return Result.ok(grant);
  }

  async setCollaborator(
    actor: RepoActor, owner: string, repo: string, username: string, permission: unknown
  ): Promise<Result<void, APIError>> {
    const repository = await this.getAdminRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    if (permission !== "read" && permission !== "write" && permission !== "admin") {
      return Result.err(badRequest("permission must be read, write or admin"));
    }
    const user = await getUserByLowerUsername(this.sql, { lowerUsername: username.trim().toLowerCase() });
    if (!user) return Result.err(notFound("user not found"));
    const { id: repositoryId, userId: ownerId, orgId } = repository.value;
    if (user.id === ownerId) return Result.err(badRequest("the owner already has access"));
    const grant = await setRepoCollaborator(this.sql, {
      repositoryId, ownerId, orgId, userId: user.id, permission,
    });
    if (!grant) return Result.err(notFound("repository not found"));
    return Result.ok(undefined);
  }

  async removeCollaborator(
    actor: RepoActor, owner: string, repo: string, username: string
  ): Promise<Result<void, APIError>> {
    const repository = await this.getAdminRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    const { id: repositoryId, userId: ownerId, orgId } = repository.value;
    const removed = await removeRepoCollaborator(this.sql, {
      repositoryId, ownerId, orgId, lowerUsername: username.trim().toLowerCase(),
    });
    if (!removed) return Result.err(notFound("collaborator not found"));
    return Result.ok(undefined);
  }

  // ---- Repository landing settings ----

  async getLandingSettings(
    actor: RepoActor | null, owner: string, repo: string
  ): Promise<Result<GetRepoLandingSettingsRow, APIError>> {
    const repository = await this.resolveReadableRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    const settings = await getRepoLandingSettings(this.sql, { repositoryId: repository.value.id });
    if (!settings) return Result.err(notFound("repository not found"));
    return Result.ok(settings);
  }

  async updateLandingSettings(
    actor: RepoActor, owner: string, repo: string, fields: Record<string, unknown>
  ): Promise<Result<GetRepoLandingSettingsRow, APIError>> {
    const repository = await this.getWritableRepo(actor, owner, repo);
    if (Result.isError(repository)) return Result.err(repository.error);
    if (repository.value.isArchived || repository.value.isMirror) {
      return Result.err(conflict("repository is not writable"));
    }
    const keys = Object.keys(fields);
    const allowed = ["landing_queue_strategy", "auto_delete_bookmark_on_land", "require_approval_count"];
    if (!keys.length || keys.some(key => !allowed.includes(key))) {
      return Result.err(badRequest("expected repository landing settings"));
    }
    const strategy = fields.landing_queue_strategy;
    if (strategy !== undefined && strategy !== "serialized" && strategy !== "parallel") {
      return Result.err(badRequest("landing_queue_strategy must be serialized or parallel"));
    }

    // The raw CLI sends -f values as strings. JSON clients may use native values.
    const rawDelete = fields.auto_delete_bookmark_on_land;
    const autoDelete = rawDelete === "true" ? true : rawDelete === "false" ? false : rawDelete;
    if (autoDelete !== undefined && typeof autoDelete !== "boolean") {
      return Result.err(badRequest("auto_delete_bookmark_on_land must be a boolean"));
    }
    const rawCount = fields.require_approval_count;
    const approvals = typeof rawCount === "string" && /^\d+$/.test(rawCount) ? Number(rawCount) : rawCount;
    if (approvals !== undefined && (typeof approvals !== "number" || !Number.isInteger(approvals) ||
        approvals < 0 || approvals > 2147483647)) {
      return Result.err(badRequest("require_approval_count must be a nonnegative 32-bit integer"));
    }
    const { id: repositoryId, userId: ownerId, orgId } = repository.value;
    const settings = await updateRepoLandingSettings(this.sql, {
      repositoryId, ownerId, orgId,
      strategy: strategy ?? null, autoDelete: autoDelete ?? null, approvals: approvals ?? null,
    });
    if (!settings) return Result.err(notFound("repository not found"));
    return Result.ok(settings);
  }

  // ---- Private helpers ----

  private async resolveOwnedOrg(
    actor: RepoActor,
    orgName: string
  ): Promise<Result<{ id: string; name: string }, APIError>> {
    const lowerName = orgName.trim().toLowerCase();
    if (!lowerName) return Result.err(badRequest("organization name is required"));
    const org = await getOrgByLowerName(this.sql, { lowerName });
    if (!org) return Result.err(notFound("organization not found"));

    const member = await getOrgMember(this.sql, {
      organizationId: org.id,
      userId: String(actor.id),
    });
    if (member?.role.trim().toLowerCase() !== "owner") {
      return Result.err(forbidden("insufficient organization permissions"));
    }
    return Result.ok(org);
  }

  private async resolveRepoByOwnerAndName(
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    const lowerOwner = owner.trim().toLowerCase();
    const lowerRepo = repo.trim().toLowerCase();

    if (lowerOwner === "") {
      return Result.err(badRequest("owner is required"));
    }
    if (lowerRepo === "") {
      return Result.err(badRequest("repository name is required"));
    }

    const repository = await getRepoByOwnerAndLowerName(this.sql, {
      owner: lowerOwner,
      lowerName: lowerRepo,
    });
    if (!repository) {
      return Result.err(notFound("repository not found"));
    }
    return Result.ok(repository);
  }

  private async resolveReadableRepo(
    viewer: RepoActor | null,
    owner: string,
    repo: string
  ): Promise<Result<RepoRow, APIError>> {
    const repoResult = await this.resolveRepoByOwnerAndName(owner, repo);
    if (Result.isError(repoResult)) return repoResult;
    const repository = repoResult.value;

    if (repository.isPublic) {
      return Result.ok(repository);
    }
    if (!viewer) {
      return Result.err(forbidden("permission denied"));
    }

    const canRead = await this.canReadRepo(repository, viewer.id);
    if (Result.isError(canRead)) return Result.err(canRead.error);
    if (!canRead.value) {
      return Result.err(forbidden("permission denied"));
    }
    return Result.ok(repository);
  }

  private async repoPermissionForUser(
    repository: RepoRow,
    userID: number
  ): Promise<
    Result<{ permission: string; isOwner: boolean }, APIError>
  > {
    // postgres.js returns bigint IDs as text, while PGlite may return numbers.
    if (repository.userId != null && String(repository.userId) === String(userID)) {
      return Result.ok({ permission: "", isOwner: true });
    }

    let teamPermission = "";

    // Org-owned repo
    if (repository.orgId) {
      const orgOwner = await isOrgOwnerForRepoUser(this.sql, {
        repositoryId: repository.id,
        userId: String(userID),
      });
      if (orgOwner?.exists) {
        return Result.ok({ permission: "", isOwner: true });
      }

      const teamPerm = await getHighestTeamPermissionForRepoUser(
        this.sql,
        {
          repositoryId: repository.id,
          userId: String(userID),
        }
      );
      // The sqlc-generated row has an unnamed field from COALESCE
      if (teamPerm) {
        // Access the first value from the row object
        const values = Object.values(teamPerm);
        teamPermission = (values[0] as string) || "";
      }
    }

    const collabPerm = await getCollaboratorPermissionForRepoUser(
      this.sql,
      {
        repositoryId: repository.id,
        userId: String(userID),
      }
    );
    const collabPermission = collabPerm?.permission ?? "";

    return Result.ok({
      permission: highestRepoPermission(teamPermission, collabPermission),
      isOwner: false,
    });
  }

  private async canReadRepo(
    repository: RepoRow,
    userID: number
  ): Promise<Result<boolean, APIError>> {
    if (repository.isPublic) return Result.ok(true);

    const permResult = await this.repoPermissionForUser(
      repository,
      userID
    );
    if (Result.isError(permResult)) return Result.err(permResult.error);
    const { permission, isOwner } = permResult.value;

    if (isOwner) return Result.ok(true);
    return Result.ok(
      permission === "read" ||
        permission === "write" ||
        permission === "admin"
    );
  }

  private async canAdminRepo(
    repository: RepoRow,
    userID: number
  ): Promise<Result<boolean, APIError>> {
    const permResult = await this.repoPermissionForUser(
      repository,
      userID
    );
    if (Result.isError(permResult)) return Result.err(permResult.error);
    const { permission, isOwner } = permResult.value;

    if (isOwner) return Result.ok(true);
    return Result.ok(permission === "admin");
  }

  private async canOwnRepo(
    repository: RepoRow,
    userID: number
  ): Promise<Result<boolean, APIError>> {
    const permResult = await this.repoPermissionForUser(
      repository,
      userID
    );
    if (Result.isError(permResult)) return Result.err(permResult.error);
    return Result.ok(permResult.value.isOwner);
  }
}

// ---------------------------------------------------------------------------
// Pagination helper
// ---------------------------------------------------------------------------

const USER_DEFAULT_PER_PAGE = 30;
const USER_MAX_PER_PAGE = 100;

function normalizePagination(
  page: number,
  perPage: number
): { page: number; perPage: number } {
  if (page < 1) page = 1;
  if (perPage < 1) perPage = USER_DEFAULT_PER_PAGE;
  if (perPage > USER_MAX_PER_PAGE) perPage = USER_MAX_PER_PAGE;
  return { page, perPage };
}

// ---------------------------------------------------------------------------
// Row types — inferred from sqlc generated types
// ---------------------------------------------------------------------------

/**
 * RepoRow is the shape returned by getRepoByOwnerAndLowerName.
 * We use a type alias for brevity since the full row has many fields.
 */
type RepoRow = NonNullable<
  Awaited<ReturnType<typeof getRepoByOwnerAndLowerName>>
>;

type RepoDetail = RepoRow & {
  parent?: Awaited<ReturnType<typeof getReadableForkParent>>;
};

type StargazerRow = Awaited<
  ReturnType<typeof listRepoStargazers>
>[number];
