import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);

async function jj(cwd: string, ...args: string[]) {
  const { stdout } = await execute(process.env.JJ_BIN ?? "jj", ["--color=never", "--no-pager", ...args], {
    cwd,
    env: { PATH: process.env.PATH, JJ_USER: "Test User", JJ_EMAIL: "test@example.com" },
  });
  return stdout.trim();
}

export function landingTarget(cwd: string) {
  return jj(cwd, "log", "--ignore-working-copy", "--no-graph", "-r", "main", "-T", "commit_id");
}

export async function createLandingStack(cwd: string) {
  const commit = async (name: string) => {
    await writeFile(join(cwd, `${name}.txt`), `${name}\n`);
    await jj(cwd, "commit", "-m", name);
    const ids = await jj(cwd, "log", "--no-graph", "-r", "@-", "-T", 'change_id ++ " " ++ commit_id');
    const [changeId, commitId] = ids.split(" ");
    if (!changeId || !commitId) throw new Error("expected a jj change ID and a commit ID");
    return { changeId, commitId };
  };
  await jj(cwd, "git", "init", "--colocate");
  const base = await commit("base");
  await jj(cwd, "bookmark", "create", "main", "-r", base.commitId);
  const first = await commit("first");
  const tip = await commit("tip");
  return { base, first, tip };
}
