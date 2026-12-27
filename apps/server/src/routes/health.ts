import { Hono, type Context } from "hono";
import { createDatabaseProbe, type DatabaseQuery } from "../lib/database-probe";

export function createHealthRoutes(
  sql: DatabaseQuery,
  requireAdmin: (c: Context) => { error?: Response },
  timeoutMs?: number,
) {
  const probe = createDatabaseProbe(sql, timeoutMs);
  const publicRoutes = new Hono();
  const adminRoutes = new Hono();

  for (const path of ["/health", "/healthz", "/api/health"]) {
    publicRoutes.get(path, (c) => {
      c.header("Cache-Control", "no-store");
      return c.json({ status: "ok" }, 200);
    });
  }

  publicRoutes.get("/readyz", async (c) => {
    c.header("Cache-Control", "no-store");
    const { error } = await probe();
    return error ? c.json({ status: "unavailable" }, 503) : c.json({ status: "ok" }, 200);
  });

  adminRoutes.get("/api/admin/system/health", async (c) => {
    c.header("Cache-Control", "no-store");
    const { error } = requireAdmin(c);
    if (error) return error;

    const result = await probe();
    if (result.error) {
      return c.json({ status: "degraded", database: { status: "error", ...result } }, 503);
    }
    return c.json({ status: "ok", database: { status: "ok", ...result } }, 200);
  });

  return { publicRoutes, adminRoutes };
}
