import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { openGuidanceSocket } from "../src/main/desktopGuidanceStream.js";

for (const provider of ["gemini", "openai"] as const) {
  test(
    provider +
      " uses fixed TLS origin, isolated header and loopback duplex with deterministic teardown",
    async () => {
      const server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
      await once(server, "listening");
      const address = server.address();
      assert.ok(typeof address === "object" && address);
      const req = { provider, model: "fixture-1", key: "fixture-only", id: crypto.randomUUID() };
      const events: string[] = [];
      const peer = once(server, "connection");
      const socket = openGuidanceSocket(
        req,
        (e) => events.push(e.type === "message" ? e.data : e.type),
        (url, opts) => {
          assert.equal(
            new URL(url).origin,
            provider === "gemini"
              ? "wss://generativelanguage.googleapis.com"
              : "wss://api.openai.com",
          );
          assert.ok(!url.includes(req.key));
          assert.equal(opts.followRedirects, false);
          assert.equal(
            opts.headers?.[provider === "gemini" ? "x-goog-api-key" : "Authorization"],
            provider === "gemini" ? req.key : "Bearer " + req.key,
          );
          return new WebSocket("ws://127.0.0.1:" + address.port);
        },
      );
      assert.ok(socket);
      try {
        const [ws] = await peer;
        await new Promise<void>((resolve) => {
          const tick = () => (events.length ? resolve() : setImmediate(tick));
          tick();
        });
        assert.deepEqual(events, ["open"]);
        const data = once(ws, "message");
        socket.send('{"test":true}');
        assert.equal(String((await data)[0]), '{"test":true}');
        ws.send('{"ok":true}');
        await new Promise<void>((resolve) => {
          const tick = () => (events.length > 1 ? resolve() : setImmediate(tick));
          tick();
        });
        assert.equal(events[1], '{"ok":true}');
        const ended = once(ws, "close");
        socket.send("x".repeat(3000000));
        await ended;
        assert.equal(events[2], "closed");
      } finally {
        socket.close();
        server.close();
      }
    },
  );
}
test("refuse invalid provider, key, and model injection before connecting", () => {
  for (const patch of [
    { provider: "x" },
    { key: "x\r\ny" },
    { model: "bad?key=x" },
    { key: "sk-subs-example" },
  ]) {
    assert.equal(
      openGuidanceSocket(
        {
          provider: "gemini",
          model: "fixture",
          key: "fixture",
          id: crypto.randomUUID(),
          ...patch,
        } as never,
        () => {},
        () => {
          throw Error("must not connect");
        },
      ),
      null,
    );
  }
});
