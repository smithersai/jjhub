import { describe, expect, test } from "bun:test";
import { cli, jsonParse, uniqueName, ORG } from "./helpers";

describe("CLI: Organizations", () => {
  const orgName = uniqueName("cli-org");

  test("jjhub org create creates a new organization", async () => {
    const result = await cli(
      ["org", "create", orgName, "--description", "CLI org e2e"],
      { json: true },
    );

    const body = jsonParse<{ name: string; description: string }>(result);
    expect(body.name).toBe(orgName);
    expect(body.description).toBe("CLI org e2e");
  });

  test("jjhub org list lists organizations", async () => {
    const result = await cli(
      ["org", "list"],
      { json: true },
    );

    const body = jsonParse<Array<{ name: string }>>(result);
    expect(Array.isArray(body)).toBe(true);
    // At minimum the seeded 'acme' org should be visible
    expect(body.some((o) => o.name === ORG)).toBe(true);
  });

  test("jjhub org team create creates a team in the org", async () => {
    const teamName = uniqueName("cli-team");
    const result = await cli(
      ["org", "team", "create", orgName, teamName, "--description", "CLI team", "--permission", "write"],
      { json: true },
    );

    const body = jsonParse<{ name: string; description: string; permission: string }>(result);
    expect(body.name).toBe(teamName);
    expect(body.description).toBe("CLI team");
    expect(body.permission).toBe("write");
  });

  test("jjhub org member add adds a member to the org", async () => {
    const result = await cli(
      ["org", "member", "add", orgName, "bob", "--role", "member"],
      { json: true },
    );

    expect(result.exitCode).toBe(0);
    const list = await cli(["org", "member", "list", orgName], { json: true });
    const members = jsonParse<Array<{ username: string; role: string }>>(list);
    expect(members.find(m => m.username === "bob")?.role).toBe("member");
  });
});
