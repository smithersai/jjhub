import { expect, test } from "bun:test";
import { API_URL, cli, jsonParse, OWNER, READ_TOKEN, uniqueName } from "./helpers";

test("workspace permissions check both token scope and repository access before provisioning", async () => {
  const name = uniqueName("cli-workspace-access");
  const repo = `${OWNER}/${name}`;
  jsonParse(await cli(["repo", "create", name], { json: true }));

  const path = `/api/repos/${repo}/workspaces`;
  const anonymous = await fetch(API_URL + path);
  expect(anonymous.status).toBe(401);
  expect(await anonymous.json()).toEqual({ message: "authentication required" });

  const ssh = await fetch(`${API_URL}${path}/${crypto.randomUUID()}/ssh`, {
    headers: { Authorization: `token ${READ_TOKEN}` },
  });
  expect(ssh.status).toBe(403);
  expect(await ssh.json()).toEqual({ message: "insufficient repository scope" });

  const outsider = process.env.JJHUB_NON_ADMIN_WRITE_TOKEN ?? "jjhub_cafebabecafebabecafebabecafebabecafebabe";
  for (const [token, message] of [[READ_TOKEN, "insufficient repository scope"], [outsider, "permission denied"]] as const) {
    const denied = await cli(["workspace", "create", "--name", "denied"], { repo, token, json: true });
    expect(denied.exitCode).not.toBe(0);
    expect(denied.stderr).toContain("403");
    expect(denied.stderr).toContain(message);
  }

  expect(jsonParse(await cli(["workspace", "list"], { repo, json: true }))).toEqual([]);
});
