import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import workspaces from "../apps/server/src/routes/workspaces";
import { ContainerSandboxClient } from "../packages/sdk/src/services/container-sandbox";

test("workspace, snapshot, session and stream routes reject anonymous requests before database access", async () => {
  const routes = workspaces.routes;
  expect(routes.length).toBeGreaterThan(0);
  for (const { path, method } of routes) {
    const url = path.replace(":owner", "alice").replace(":repo", "demo").replace(":id", crypto.randomUUID());
    const response = await workspaces.request(url, { method });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ message: "authentication required" });
  }
});

test("a local workspace image must be one unambiguous, complete image ID", async () => {
  const client = ContainerSandboxClient.withRuntime("docker");
  for (const localImageId of ["", "workspace:latest", "sha256:abcdef"]) {
    await expect(client.createVM({ localImageId })).rejects.toThrow("local sha256 image ID");
  }
  await expect(client.createVM({
    localImageId: `sha256:${"a".repeat(64)}`, image: "workspace:latest",
  })).rejects.toThrow("local sha256 image ID");
});

test("CLI CI builds the OpenSSH stage before the server starts and verifies container removal", () => {
  const workflow = readFileSync(new URL("../.github/workflows/e2e.yml", import.meta.url), "utf8");
  const { jobs } = Bun.YAML.parse(workflow) as { jobs: { e2e: { steps: { run?: string }[] } } };
  const steps = jobs.e2e.steps;
  const build = steps.findIndex(step => step.run?.includes("docker build --target workspace-ssh"));
  const suite = steps.findIndex(step => step.run?.includes("bun run test:e2e"));
  const cleanup = steps.findIndex(step => step.run?.includes("docker ps -aq"));
  expect(build).toBeGreaterThanOrEqual(0);
  expect(build).toBeLessThan(suite);
  expect(steps[build]?.run).toContain("docker image inspect");
  expect(steps[build]?.run).toContain('JJHUB_WORKSPACE_IMAGE_ID=$image" >> "$GITHUB_ENV"');
  expect(cleanup).toBeGreaterThan(suite);
  expect(steps[cleanup]?.run).toContain("ancestor=$JJHUB_WORKSPACE_IMAGE_ID");
});
