import { expect, test } from "bun:test";
import { createHealthRoutes } from "../apps/server/src/routes/health";

const adminPath = "/api/admin/system/health";
const authorized = () => ({});

test("liveness never queries the DB and unauthorized requests cannot invoke the admin probe", async () => {
  let calls = 0;
  const { publicRoutes, adminRoutes } = createHealthRoutes(
    async () => { calls++; },
    (c) => ({ error: c.json({ message: "denied" }, 401) }),
  );
  for (const path of ["/health", "/healthz", "/api/health"]) {
    const response = await publicRoutes.request(path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  }
  expect((await publicRoutes.request(adminPath)).status).toBe(404);
  expect((await adminRoutes.request(adminPath)).status).toBe(401);
  expect(calls).toBe(0);
});

test("concurrent readiness and admin requests share one tagged query and never cache success", async () => {
  const statements: string[] = [];
  const { publicRoutes, adminRoutes } = createHealthRoutes(async (strings) => {
    statements.push(strings.join(""));
  }, authorized);
  const [publicResponse, adminResponse] = await Promise.all([
    publicRoutes.request("/readyz"),
    adminRoutes.request(adminPath),
  ]);
  expect(statements).toEqual(["SELECT 1"]);
  for (const response of [publicResponse, adminResponse]) {
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(await publicResponse.json()).toEqual({ status: "ok" });
  expect(await adminResponse.json()).toEqual({
    status: "ok",
    database: { status: "ok", latency: expect.stringMatching(/^\d+ms$/) },
  });

  await publicRoutes.request("/readyz");
  expect(statements).toHaveLength(2);
});

test("failed queries and synchronous driver errors return sanitized 503s", async () => {
  const failure = new Error("driver details must stay private");
  for (const sql of [() => Promise.reject(failure), () => { throw failure; }]) {
    const { publicRoutes, adminRoutes } = createHealthRoutes(sql, authorized);
    const ready = await publicRoutes.request("/readyz");
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({ status: "unavailable" });
    const admin = await adminRoutes.request(adminPath);
    expect(admin.status).toBe(503);
    expect(await admin.json()).toEqual({
      status: "degraded",
      database: {
        status: "error", error: "database unavailable", latency: expect.stringMatching(/^\d+ms$/),
      },
    });
  }
});

test("timeouts are shared until the underlying query settles and a fresh query recovers", async () => {
  const pending = Promise.withResolvers<void>();
  let calls = 0;
  const { publicRoutes, adminRoutes } = createHealthRoutes(
    () => ++calls === 1 ? pending.promise : Promise.resolve(),
    authorized,
    10,
  );
  const ready = await publicRoutes.request("/readyz");
  expect(ready.status).toBe(503);
  expect(await ready.json()).toEqual({ status: "unavailable" });
  const admin = await adminRoutes.request(adminPath);
  expect(admin.status).toBe(503);
  expect(await admin.json()).toEqual({
    status: "degraded",
    database: { status: "error", error: "database timeout", latency: expect.stringMatching(/^\d+ms$/) },
  });
  expect(calls).toBe(1);
  pending.reject(new Error("late failure"));
  await Bun.sleep(0);
  expect((await publicRoutes.request("/readyz")).status).toBe(200);
  expect(calls).toBe(2);
});
