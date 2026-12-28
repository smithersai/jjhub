import { expect, test } from "bun:test";
import {
  createMockServer,
  expectHeader,
  runCli,
  withSandbox,
  writeConfig,
} from "./helpers";

test("beta waitlist list uses the admin alpha path", async () => {
  await withSandbox("jjhub-alpha-", async (sandbox) => {
    const server = createMockServer([
      {
        method: "GET",
        path: "/api/admin/alpha/waitlist",
        assert({ query, request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
          expect(query.get("status")).toBe("pending");
          expect(query.get("page")).toBe("2");
          expect(query.get("per_page")).toBe("25");
        },
        response: { json: { entries: [] } },
      },
    ]);

    try {
      writeConfig(sandbox.cfgHome, server.url);
      const result = await runCli(
        ["beta", "waitlist", "list", "--status", "pending", "--page", "2", "--per-page", "25"],
        {
          cwd: sandbox.root,
          env: sandbox.env(),
        },
      );

      expect(result.exitCode).toBe(0);
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});

test("beta waitlist approve posts to the admin alpha approve endpoint", async () => {
  await withSandbox("jjhub-alpha-", async (sandbox) => {
    const server = createMockServer([
      {
        method: "POST",
        path: "/api/admin/alpha/waitlist/approve",
        assert({ bodyText, request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
          expect(JSON.parse(bodyText)).toEqual({ email: "invitee@example.com" });
        },
        response: { json: { email: "invitee@example.com", status: "approved" } },
      },
    ]);

    try {
      writeConfig(sandbox.cfgHome, server.url);
      const result = await runCli(
        ["beta", "waitlist", "approve", "--email", "invitee@example.com"],
        {
          cwd: sandbox.root,
          env: sandbox.env(),
        },
      );

      expect(result.exitCode).toBe(0);
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});

test("beta whitelist commands use the admin alpha whitelist paths", async () => {
  await withSandbox("jjhub-alpha-", async (sandbox) => {
    const server = createMockServer([
      {
        method: "POST",
        path: "/api/admin/alpha/whitelist",
        assert({ bodyText, request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
          expect(JSON.parse(bodyText)).toEqual({
            identity_type: "email",
            identity_value: "alpha@example.com",
          });
        },
        response: {
          status: 201,
          json: { identity_type: "email", identity_value: "alpha@example.com" },
        },
      },
      {
        method: "GET",
        path: "/api/admin/alpha/whitelist",
        response: { json: [] },
      },
      {
        method: "DELETE",
        path: "/api/admin/alpha/whitelist/email/alpha%40example.com",
        assert({ request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
        },
        response: { status: 204 },
      },
    ]);

    try {
      writeConfig(sandbox.cfgHome, server.url);

      const addResult = await runCli(
        ["beta", "whitelist", "add", "--type", "email", "--value", "alpha@example.com"],
        {
          cwd: sandbox.root,
          env: sandbox.env(),
        },
      );
      expect(addResult.exitCode).toBe(0);

      const listResult = await runCli(["beta", "whitelist", "list"], {
        cwd: sandbox.root,
        env: sandbox.env(),
      });
      expect(listResult.exitCode).toBe(0);

      const removeResult = await runCli(
        ["beta", "whitelist", "remove", "--type", "email", "--value", "alpha@example.com"],
        {
          cwd: sandbox.root,
          env: sandbox.env(),
        },
      );
      expect(removeResult.exitCode).toBe(0);

      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});

test("alpha signup omits credentials and admin alpha uses authenticated endpoints", async () => {
  await withSandbox("jjhub-alpha-", async (sandbox) => {
    const email = "alpha+invite@example.com";
    const server = createMockServer([
      {
        method: "POST",
        path: "/api/alpha/waitlist",
        assert({ bodyText, request }) {
          expect(request.headers.has("authorization")).toBe(false);
          expect(JSON.parse(bodyText)).toEqual({ email, source: "cli", note: "Please invite me" });
        },
        response: { json: { email, status: "pending" } },
      },
      {
        method: "GET",
        path: "/api/admin/alpha/waitlist",
        assert({ query, request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
          expect(query.get("status")).toBe("pending");
          expect(query.get("per_page")).toBe("5");
        },
        response: { json: { items: [{ email }], total: 1 } },
      },
      {
        method: "DELETE",
        path: "/api/admin/alpha/whitelist/email/alpha%2Binvite%40example.com",
        assert({ request }) {
          expectHeader(request, "authorization", "token jjhub_testtoken");
        },
        response: { status: 204 },
      },
    ]);
    try {
      writeConfig(sandbox.cfgHome, server.url + "/api");
      const opts = { cwd: sandbox.root, env: sandbox.env() };
      const join = await runCli(["alpha", "waitlist", "join", "--email", email, "--note", "Please invite me", "--json"], opts);
      expect(join.exitCode).toBe(0);
      expect(JSON.parse(join.stdout)).toEqual({ email, status: "pending" });
      const list = await runCli(["admin", "alpha", "waitlist", "list", "--status", "pending", "--per-page", "5", "--json"], opts);
      expect(list.exitCode).toBe(0);
      expect(JSON.parse(list.stdout)).toEqual({ items: [{ email }], total: 1 });
      const del = await runCli(["admin", "alpha", "whitelist", "delete", "--type", "email", "--value", email], opts);
      expect(del.exitCode).toBe(0);
      server.assertSatisfied();
    } finally {
      server.stop();
    }
  });
});
