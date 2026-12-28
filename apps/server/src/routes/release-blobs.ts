import { Hono, type Context } from "hono";
import { badRequest, conflict, forbidden, notFound, writeRouteError, type getBlobStore, type ReleaseService } from "@jjhub/sdk";

async function* readUpload(request: Request, size: number) {
  let remaining = size;
  if (request.body) {
    for await (const chunk of request.body) {
      remaining -= chunk.byteLength;
      if (remaining < 0) throw badRequest("asset exceeds declared size");
      yield chunk;
    }
  }
  if (remaining > 0) throw badRequest("asset is smaller than declared size");
}

export function createReleaseBlobRoutes(
  store: ReturnType<typeof getBlobStore>,
  release: Pick<ReleaseService, "getLocalAssetSize">,
) {
  const app = new Hono();

  async function resolveTransfer(c: Context, operation: "upload" | "download") {
    const key = c.req.param("key")!;
    const token = c.req.query("token") ?? "";
    const expires = Number(c.req.query("expires"));
    if (!store.verifyToken(operation, key, token, expires)) {
      throw forbidden("invalid or expired asset URL");
    }
    const status = operation === "upload" ? "pending" : "ready";
    const size = await release.getLocalAssetSize(key, status);
    return { key, size };
  }

  app.put("/api/blobs/upload/:key", async (c) => {
    try {
      const { key, size } = await resolveTransfer(c, "upload");
      await store.putOnce(key, readUpload(c.req.raw, size));
      return c.body(null, 204);
    } catch (err) {
      if (err instanceof Error && "code" in err && err.code === "EEXIST") {
        return writeRouteError(c, conflict("asset already uploaded"));
      }
      return writeRouteError(c, err);
    }
  });

  app.get("/api/blobs/download/:key", async (c) => {
    try {
      const { key } = await resolveTransfer(c, "download");
      if (!(await store.exists(key))) throw notFound("release asset blob not found");
      return new Response(store.file(key), {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": "attachment",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    } catch (err) {
      return writeRouteError(c, err);
    }
  });

  return app;
}
