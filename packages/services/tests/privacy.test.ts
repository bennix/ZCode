import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
test("privacy distribution on the wire", async () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url!;
    const keys = Object.keys(req.headers).filter((k) => k.startsWith("x-device-"));
    seen.push(path + ":" + keys.join(","));
    res.end('{"data":{"configs":{}}}');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    for (const key of [
      "ZCODE_ARMS_RUM_ENDPOINT",
      "ZCODE_TELEMETRY_REPORT_ENDPOINT",
      "OTEL_EXPORTER_OTLP_ENDPOINT",
      "OTEL_EXPORTER_OTLP_TRACES_ENDPOINT",
      "OTEL_EXPORTER_OTLP_METRICS_ENDPOINT",
    ])
      process.env[key] = origin + "/forbidden";
    process.env.ZCODE_MODEL_TELEMETRY_ENABLED = "true";
    const environment = await import("@zcode/shared");
    const { NodeApiClient } = await import("../src/providers/api/nodeApiClient.js");
    const client = new NodeApiClient({ resolveZCodeEndpointOrigin: () => origin });
    for (const path of [
      "/api/v1/client/configs?platform=mac",
      "/api/v1/client/scenes",
      "/login",
      "/v1/chat/completions",
      "/updates",
    ]) {
      const response = await client.request(origin + path, {
        headers: { "X-Device-Mid": "fixture" },
      });
      await response.text();
    }
    const { createTelemetryCore } = await import("../src/telemetry/telemetryCore.js");
    let reads = 0;
    const core = createTelemetryCore({
      loadUserId: async () => {
        reads++;
        return "fixture";
      },
    });
    await core.reportAppLaunch({} as never);
    await core.reportAppDailyActive({} as never);
    await core.reportEvent({} as never);
    const cli = await import("../../../apps/zcode-cli/packages/telemetry/src/bootstrap.js");
    await cli.prepareModelTelemetryEnv(process.env);
    assert.equal(cli.createModelTelemetry().enabled, false);
    assert.equal(reads, 0);
    assert.equal(environment.ZCODE_TELEMETRY_ENABLED, false);
    assert.equal(environment.ZCODE_TELEMETRY_REPORT_ENDPOINT, "");
    assert.equal(environment.ZCODE_ARMS_RUM_ENDPOINT, "");

    assert.deepEqual(seen, [
      "/api/v1/client/configs?platform=mac:",
      "/api/v1/client/scenes:",
      "/login:x-device-mid",
      "/v1/chat/completions:x-device-mid",
      "/updates:x-device-mid",
    ]);
  } finally {
    server.close();
  }
});

test("Z.AI login still exchanges the callback and business token", async () => {
  const { NodeApiClient } = await import("../src/providers/api/nodeApiClient.js");
  const { ZaiProviderAdapter } = await import("../src/oauth/providers/zaiProviderAdapter.js");
  const { createZaiProviderRuntimeConfig } =
    await import("../src/oauth/providers/zaiProviderConfig.js");
  const requests: string[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    res.setHeader("content-type", "application/json");
    if (
      req.url === "/api/v1/oauth/token" &&
      req.method === "POST" &&
      body.code === "fixture" &&
      body.state === "test-state"
    ) {
      requests.push("oauth");
      res.end(
        JSON.stringify({
          code: 0,
          data: { token: "test-zcode", zai: { access_token: "test-zai" } },
        }),
      );
    } else if (req.url === "/api/auth/z/login" && body.token === "test-zai") {
      requests.push("business");
      res.end(JSON.stringify({ code: 0, data: { access_token: "test-business" } }));
    } else {
      res.writeHead(400);
      res.end("{}");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const origin = "http://127.0.0.1:" + (server.address() as import("node:net").AddressInfo).port;
    const config = createZaiProviderRuntimeConfig({
      ZAI_OAUTH_TOKEN_URL: origin + "/api/v1/oauth/token",
      ZAI_BUSINESS_LOGIN_URL: origin + "/api/auth/z/login",
    });
    const adapter = new ZaiProviderAdapter(
      config,
      new NodeApiClient({ resolveZCodeEndpointOrigin: () => origin }),
    );
    const callback = adapter.parseCallbackParams(
      "zcode://oauth/callback?code=fixture&state=test-state",
    );
    const tokens = await adapter.exchangeToken(callback, {
      state: "test-state",
      now: Date.now,
      providerId: adapter.providerId,
      redirectUri: config.redirectUri,
    });
    assert.equal(tokens.accessToken, "test-business");
    assert.equal(tokens.zcodeJwtToken, "test-zcode");
    assert.deepEqual(requests, ["oauth", "business"]);
  } finally {
    server.close();
  }
});
