import { expect, spyOn, test } from "bun:test";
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

const localImageId = `sha256:${"a".repeat(64)}`;
const containerId = "b".repeat(64);
const bindings = JSON.stringify({
  "22/tcp": [{ HostIp: "127.0.0.1", HostPort: "32122" }],
  "53/udp": [{ HostIp: "0.0.0.0", HostPort: "32153" }],
  "80/tcp": null,
  "443/tcp": [{ HostPort: "1234x" }],
  "22bad/tcp": [{ HostPort: "32120" }],
});

// Exercise real process I/O without resolving or invoking a container runtime.
async function withRuntime(
  runtime: "docker" | "podman",
  exercise: (
    client: ContainerSandboxClient,
    inspect: (reply: string | null, exitCode?: number) => void,
    calls: string[]
  ) => Promise<void>
) {
  const calls: string[] = [];
  const spawn = Bun.spawn;
  const inspections: Array<{ stdout: string | null; code: number }> = [];
  const stub = spyOn(Bun, "spawn").mockImplementation(((cmd: string[]) => {
    expect(cmd[0]).toBe(runtime);
    calls.push(cmd.slice(1).join(" "));
    const options = { stdout: "pipe", stderr: "pipe" } as const;
    const response = cmd[1] === "inspect" ? inspections.shift() : { stdout: containerId, code: 0 };
    if (!response) throw new Error("unexpected container inspection");
    if (response.stdout === null) return spawn(["/bin/sleep", "10"], options);
    return spawn([
      "/bin/sh", "-c", 'printf "%s" "$1"; exit "$2"', runtime, response.stdout, String(response.code),
    ], options);
  }) as typeof Bun.spawn);
  try {
    await exercise(ContainerSandboxClient.withRuntime(runtime), (stdout, code = 0) => {
      inspections.push({ stdout, code });
    }, calls);
    expect(inspections).toHaveLength(0);
  } finally {
    stub.mockRestore();
  }
}

for (const runtime of ["docker", "podman"] as const) {
  test(`${runtime} resolves health and ports in one inspection on creation, resume and status`, async () => {
    await withRuntime(runtime, async (client, inspect, calls) => {
      inspect(`healthy|${bindings}`);
      const created = await client.createVM({
        localImageId,
        ports: [{ containerPort: 53, hostPort: 0, protocol: "udp" }],
      });
      expect(created.vmId).toBe(containerId);
      expect(created.ports).toEqual([
        { containerPort: 22, hostPort: 32122, protocol: "tcp" },
        { containerPort: 53, hostPort: 32153, protocol: "udp" },
      ]);
      inspect(`healthy|${bindings}`);
      const resumed = await client.startVM(containerId);
      expect(resumed.ports).toEqual(created.ports);
      inspect(JSON.stringify({
        State: { Running: true, Health: { Status: "healthy" } },
        NetworkSettings: { Ports: JSON.parse(bindings) },
      }));
      const status = await client.getVM(containerId);
      expect(status.health).toBe("healthy");
      expect(status.ports).toEqual(created.ports);

      expect(calls.map(line => line.split(" ")[0])).toEqual(["run", "inspect", "start", "inspect", "inspect"]);
      expect(calls[0]).toContain("--pull=never");
      expect(calls[0]).toContain("-p 127.0.0.1::22/tcp");
      expect(calls[0]).toContain("--health-interval 5s --health-retries 10 --health-start-period 5s");
      if (runtime === "docker") expect(calls[0]).toContain("--health-start-interval 250ms");
      else expect(calls[0]).not.toContain("--health-start-interval");
      for (const line of [calls[1], calls[3]]) {
        expect(line).toContain(".State.Health.Status");
        expect(line).toContain("|{{json .NetworkSettings.Ports}}");
      }
    });
  });
}

test("failed health and port resolution reap only newly created containers", async () => {
  await withRuntime("docker", async (client, inspect, calls) => {
    inspect(`starting|${bindings}`);
    inspect(`healthy|${bindings}`, 1);
    inspect(`unhealthy|${bindings}`);
    await expect(client.createVM({ localImageId })).rejects.toThrow("became unhealthy");
    inspect(`unhealthy|${bindings}`);
    await expect(client.startVM("existing")).rejects.toThrow("became unhealthy");
    inspect("healthy|null");
    await expect(client.createVM({ localImageId })).rejects.toThrow("did not publish 22/tcp");
    inspect("healthy|invalid");
    await expect(client.createVM({ localImageId })).rejects.toThrow(SyntaxError);
    await expect(client.createVM({ localImageId, healthcheckTimeoutSecs: 0 }))
      .rejects.toThrow("did not become healthy");
    expect(calls.filter(line => line.startsWith("rm "))).toEqual(Array(4).fill(`rm -v --force ${containerId}`));
  });
});

test("a stalled inspect is bounded by the readiness deadline and reaps the new container", async () => {
  await withRuntime("docker", async (client, inspect, calls) => {
    inspect(null);
    await expect(client.createVM({ localImageId, healthcheckTimeoutSecs: 0.1 }))
      .rejects.toThrow(/^docker inspect timed out after \d+ms$/);
    expect(calls.at(-1)).toBe(`rm -v --force ${containerId}`);
  });
});
