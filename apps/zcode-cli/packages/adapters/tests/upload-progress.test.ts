import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { withUploadProgress } from "../src/network/upload-progress.js";
import { createNetworkProxyFetch } from "../src/network/proxy-fetch.js";

for (const proxy of [false, true]) {
  test(
    "byte progress preserves UTF-8 JSON and content length " + (proxy ? "proxy" : "direct"),
    async () => {
      const body = JSON.stringify({ prompt: "长提示词".repeat(60000) });
      let received = "";
      const server = createServer(async (req, res) => {
        req.setEncoding("utf8");
        for await (const chunk of req) received += chunk;
        res.end("ok");
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      try {
        const addr = server.address();
        assert.ok(addr && typeof addr === "object");
        const url = "http://127.0.0.1:" + addr.port;
        const send = createNetworkProxyFetch(proxy ? { httpProxy: url, env: {} } : {});
        const progress: number[] = [];
        const response = await withUploadProgress(
          async (bytes, total) => {
            assert.equal(total, Buffer.byteLength(body));
            progress.push(bytes);
          },
          () =>
            send(proxy ? "http://test.invalid/model" : url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body,
            }),
        );
        assert.equal(await response.text(), "ok");
        assert.equal(received, body);
        assert.ok(progress.length >= 3);
        assert.equal(progress[0], 0);
        assert.equal(progress.at(-1), Buffer.byteLength(body));
        assert.deepEqual(
          progress,
          [...new Set(progress)].sort((a, b) => a - b),
        );
      } finally {
        server.closeAllConnections();
        server.close();
      }
    },
  );
}

test("short prompts keep the original transport and report no intermediate chunks", async () => {
  const body = "打印 42";
  const send = createNetworkProxyFetch({
    fetch: async (_, init) => {
      assert.equal(init?.body, body);
      return new Response("ok");
    },
  });
  await withUploadProgress(
    async () => {},
    () => send("https://test.invalid", { method: "POST", body }),
  );
});
