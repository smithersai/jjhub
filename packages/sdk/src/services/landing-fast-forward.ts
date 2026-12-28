import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { conflict, internal } from "../lib/errors";

const execute = promisify(execFile);

// RepoHost uses colocated jj repositories. Only use canonical names returned
// by the database, and never follow links into a different repository.
async function landingDirectory(root: string, owner: string, repo: string) {
  if (![owner, repo].every((name) => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name))) {
    throw conflict("invalid repository location");
  }
  try {
    const base = await realpath(root);
    const cwd = join(base, owner, repo);
    for (const dir of [join(base, owner), cwd, join(cwd, ".jj"), join(cwd, ".git")]) {
      if (!(await lstat(dir)).isDirectory()) throw new Error("invalid repository directory");
    }
    return cwd;
  } catch {
    throw conflict("landing requires a colocated jj repository on the server");
  }
}

/** Fast-forward exactly the requested linear stack, in tip-first order. */
export async function fastForwardLanding(
  owner: string,
  repo: string,
  target: string,
  changeIds: string[],
  requestId: string,
  root = join(process.env.JJHUB_DATA_DIR ?? "./data", "repos"),
): Promise<void> {
  if (!/^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(target)
      || !changeIds.length || !changeIds.every((id) => /^[k-z]{32}$/.test(id))) {
    throw conflict("landing requires a valid target bookmark and full jj change IDs");
  }
  const cwd = await landingDirectory(root, owner, repo);
  async function run(binary: "git" | "jj", ...args: string[]) {
    try {
      const { stdout } = await execute(binary, args, {
        cwd,
        timeout: 10_000,
        env: {
          PATH: process.env.PATH,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
          GIT_COMMITTER_NAME: "JJHub",
          GIT_COMMITTER_EMAIL: "jjhub@localhost",
          JJ_USER: "JJHub",
          JJ_EMAIL: "jjhub@localhost",
        },
      });
      return stdout.trim();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw internal(`${binary} is required to land changes`);
      }
      throw conflict(`could not ${binary} ${args[0]} the requested stack on ${target}`);
    }
  }

  const ref = `refs/heads/${target}`;
  await run("git", "check-ref-format", ref);
  const current = await run("git", "show-ref", "--verify", "--hash", ref);
  const bookmark = `bookmarks(exact:"${target}")`;
  const readBookmark = () =>
    run("jj", "log", "--ignore-working-copy", "--no-graph", "-r", bookmark, "-T", "commit_id");
  await run("jj", "git", "import", "--ignore-working-copy");
  if (await readBookmark() !== current) throw conflict("target bookmark is divergent");

  // The Git ref and PostgreSQL cannot commit atomically. If Git succeeded but
  // the database rolled back, validate the original range on a retry. Never
  // infer completion from a matching tip alone or rewind a subsequent push.
  const lastUpdate = await run("git", "reflog", "show", "-1", "--format=%gs", ref);
  const marker = /^jjhub land (\d+) from ([a-f0-9]{40}) to ([a-f0-9]{40})$/.exec(lastUpdate);
  const replay = marker && marker[1] === requestId && marker[3] === current;
  const base = replay ? marker[2]! : current;

  const stack = await run("jj", "log", "--ignore-working-copy", "--no-graph",
    "--limit", String(changeIds.length + 1), "-r", `${base}..${changeIds[0]}`,
    "-T", 'change_id ++ " " ++ commit_id ++ " " ++ if(conflict, "1", "0") ++ " " ++ parents.map(|p| p.commit_id()).join(",") ++ "\\n"');
  const rows = stack.split("\n").map((line) => line.split(" "));
  if (rows.length !== changeIds.length || rows.some(([change, commit, conflicted, parent], i) =>
    change !== changeIds[i] || !commit || conflicted !== "0" || parent !== (rows[i + 1]?.[1] ?? base)
  )) {
    throw conflict("expected the complete conflict-free stack based on the target, tip first");
  }

  const tip = rows[0]![1]!;
  if (replay) {
    if (tip !== current || await run("git", "show-ref", "--verify", "--hash", ref) !== tip) {
      throw conflict("target bookmark changed after the previous landing");
    }
    return;
  }

  // Compare and swap so a concurrent push can never be overwritten.
  const message = `jjhub land ${requestId} from ${base} to ${tip}`;
  await run("git", "update-ref", "--no-deref", "--create-reflog", "-m", message, ref, tip, base);
  await run("jj", "git", "import", "--ignore-working-copy");
  if (await readBookmark() !== tip) throw conflict("target bookmark changed during landing");
}
