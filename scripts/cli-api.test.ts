import { expect, test } from "bun:test";
import { BUN, createCli, JJHUB_ENTRY, jsonParse } from "../e2e/cli/helpers";

test("api forwards repeated fields and headers with short and long options", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      return Response.json({
        method: request.method,
        path: new URL(request.url).pathname,
        header: request.headers.get("x-demo"),
        body: await request.json(),
      });
    },
  });
  try {
    const run = createCli([BUN, JJHUB_ENTRY], server.url.origin, "synthetic");
    for (const [method, field, header] of [["-X", "-f", "-H"], ["--method", "--field", "--header"]] as const) {
      const result = await run([
        "api", method, "POST", "/echo", field, "title=a=b", field, "body=", header, "X-Demo: a:b",
      ], { json: true });
      expect(jsonParse(result)).toEqual({
        method: "POST", path: "/echo", header: "a:b", body: { title: "a=b", body: "" },
      });
    }
  } finally {
    server.stop(true);
  }
});
