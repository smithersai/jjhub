import { expect, test } from "bun:test";
import { createMockServer, runCli, withSandbox, writeConfig } from "./helpers";

test("status verifies the username and rejects empty or rejected credentials", async () => {
  await withSandbox("jjhub-status-", async (sandbox) => {
    const server = createMockServer([
      { method: "GET", path: "/api/user", response: { json: { username: "alice" } } },
      { method: "GET", path: "/api/user", response: { status: 401 } },
      { method: "GET", path: "/api/user", response: { json: {} } },
    ]);
    try {
      writeConfig(sandbox.cfgHome, server.url, "");
      const status = (token: string) => runCli(["--format", "json", "auth", "status"], {
        cwd: sandbox.root,
        env: sandbox.env({ JJHUB_TOKEN: token }),
      });
      const result = await status("jjhub_fixture");
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ username: "alice", user: "alice", logged_in: true });
      for (const token of ["", "jjhub_rejected", "jjhub_malformed_response"]) {
        const error = await status(token);
        expect(error.exitCode).not.toBe(0);
        expect(error.stdout + error.stderr).not.toContain("jjhub_");
      }
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});

test("token commands keep the active token private and require confirmation for deletion", async () => {
  await withSandbox("jjhub-token-", async (sandbox) => {
    const summary = { id: 7, name: "build", scopes: ["read:repository"], token_last_eight: "01234567" };
    const server = createMockServer([
      {
        method: "POST", path: "/api/user/tokens", times: 2,
        assert({ json }) {
          expect(json()).toEqual({ name: "build", scopes: ["read:repository"] });
        },
        response: { status: 201, json: { ...summary, token: "jjhub_new" } },
      },
      { method: "GET", path: "/api/user/tokens", response: { json: [{ ...summary, token: "jjhub_new" }] } },
      { method: "DELETE", path: "/api/user/tokens/7", response: { status: 204 } },
    ]);
    try {
      writeConfig(sandbox.cfgHome, server.url, "");
      const token = (...args: string[]) => runCli(["--format", "json", "auth", "token", ...args], {
        cwd: sandbox.root,
        env: sandbox.env({ JJHUB_TOKEN: "jjhub_active" }),
      });
      for (const args of [["unknown"], ["delete", "7"], ["delete", "7abc", "--yes"], ["create", "build"]]) {
        const result = await token(...args);
        expect(result.exitCode).not.toBe(0);
        expect(result.stdout + result.stderr).not.toContain("jjhub_active");
      }
      expect(server.requests).toHaveLength(0);
      for (const name of [["build"], ["--name", "build"]]) {
        const result = await token("create", ...name, "--scopes", "read:repository");
        expect(result.exitCode).toBe(0);
        expect(JSON.parse(result.stdout)).toEqual({ ...summary, token: "jjhub_new" });
      }
      const listed = await token("list");
      expect(listed.exitCode).toBe(0);
      expect(JSON.parse(listed.stdout)).toEqual([summary]);
      expect((await token("delete", "7", "--yes")).exitCode).toBe(0);
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});

test("profile and email commands address the current account and the public profile separately", async () => {
  await withSandbox("jjhub-user-", async (sandbox) => {
    const email = { id: 5, email: "alice@example.com", is_activated: false, is_primary: false };
    const server = createMockServer([
      { method: "GET", path: "/api/user", response: { json: { username: "alice" } } },
      { method: "GET", path: "/api/users/bob", response: { json: { username: "bob" } } },
      {
        method: "POST", path: "/api/user/emails", response: { status: 201, json: email },
        assert({ json }) { expect(json()).toEqual({ email: email.email }); },
      },
      { method: "GET", path: "/api/user/emails", response: { json: [email] } },
      {
        method: "POST", path: "/api/user/emails/5/verify", response: { status: 204 },
        assert({ bodyText }) { expect(bodyText).toBe(""); },
      },
      {
        method: "POST", path: "/api/user/emails/5/verify", times: 2, response: { status: 204 },
        assert({ json }) { expect(json()).toEqual({ code: "fixture-code" }); },
      },
      { method: "DELETE", path: "/api/user/emails/5", response: { status: 204 } },
    ]);
    try {
      writeConfig(sandbox.cfgHome, server.url);
      const run = async (...args: string[]) => {
        const result = await runCli(["--format", "json", ...args], {
          cwd: sandbox.root, env: sandbox.env(),
        });
        expect(result.exitCode).toBe(0);
        return JSON.parse(result.stdout);
      };
      expect(await run("user", "view")).toEqual({ username: "alice" });
      expect(await run("user", "view", "bob")).toEqual({ username: "bob" });
      expect(await run("email", "add", email.email)).toEqual(email);
      expect(await run("email", "list")).toEqual([email]);
      expect(await run("email", "verify", "5")).toEqual({ id: 5, status: "queued" });
      expect(await run("email", "verify", "5", "--code", "fixture-code")).toEqual({ id: 5, status: "verified" });
      const piped = await runCli(["email", "verify", "5", "--code-stdin"], {
        cwd: sandbox.root, env: sandbox.env(), stdin: "fixture-code\n",
      });
      expect(piped.exitCode).toBe(0);
      expect(piped.stdout + piped.stderr).not.toContain("fixture-code");
      expect(await run("email", "remove", "5")).toEqual({ id: 5, status: "removed" });
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});
