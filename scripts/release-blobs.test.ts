import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createReleaseBlobRoutes } from "../apps/server/src/routes/release-blobs";
import { createBlobStore } from "../packages/sdk/src/lib/blob";

const key = "repos/1/releases/2/assets/3/asset #1.bin";

test("signed release URLs expire and bind both the operation and the object", async () => {
  const store = createBlobStore();
  let lookups = 0;
  const routes = createReleaseBlobRoutes(store, {
    async getLocalAssetSize() { lookups++; return 0; },
  });
  const download = store.generateDownloadURL(key, 60_000);
  const expired = store.generateDownloadURL(key, -1);
  for (const url of [expired, download.split("?")[0]!, download.replace("asset%", "other%")]) {
    expect((await routes.request(url)).status).toBe(403);
  }
  expect((await routes.request(download.replace("/download/", "/upload/"), { method: "PUT" })).status).toBe(403);
  expect(lookups).toBe(0);
});

test("local uploads publish only complete files and preserve the first successful upload", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jjhub-release-"));
  try {
    const store = createBlobStore(dir);
    const upload = store.generateUploadURL(key, "application/octet-stream", 60_000);
    const download = store.generateDownloadURL(key, 60_000);
    const routes = createReleaseBlobRoutes(store, {
      async getLocalAssetSize(requested) {
        expect(requested).toBe(key);
        return 3;
      },
    });
    const put = (body: Uint8Array) => routes.request(upload, { method: "PUT", body });
    for (const size of [2, 4]) {
      expect((await put(new Uint8Array(size))).status).toBe(400);
      expect(await store.exists(key)).toBe(false);
    }
    const contents = new Uint8Array([0, 128, 255]);
    expect((await put(contents)).status).toBe(204);
    expect((await put(new Uint8Array(3))).status).toBe(409);
    const response = await routes.request(download);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Disposition")).toBe("attachment");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(contents);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
