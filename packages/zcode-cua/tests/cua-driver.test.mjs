import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cuaDriverEnvironment,
  resolveCuaDriverPath,
  createCuaDriverRuntime,
} from "../cua-driver.js";

const context = { workspaceKey: "one", sessionId: "one", runtimeScope: "main" };
function fixture() {
  const calls = [];
  const hosts = [];
  const runtime = createCuaDriverRuntime({
    env: {},
    platform: "darwin",
    arch: "arm64",
    startHost: async () => {
      const host = {
        closed: false,
        async call(method, args) {
          calls.push({ host, method, args });
          if (method === "tools/list")
            return {
              tools: [
                "get_window_state",
                "click",
                "run_steps",
                "check_permissions",
                "run_shell",
              ].map((name) => ({
                name,
                inputSchema: { properties: { session: { type: "string" } } },
              })),
            };
          return {
            content: [{ type: "text", text: "ok" }],
            structuredContent: { snapshot_id: "s00000001" },
            _meta: { verification: true },
          };
        },
        async dispose() {
          this.closed = true;
        },
      };
      hosts.push(host);
      return host;
    },
  });
  const call = (name, args = {}, ctx = context) =>
    runtime.execute({
      toolName: "platform.call",
      arguments: { name, arguments: args },
      context: ctx,
    });
  return { runtime, calls, hosts, call };
}

test("Driver filters discovery, owns session identity, and preserves structured results", async () => {
  const f = fixture();
  try {
    const discovery = await f.runtime.execute({ toolName: "platform.describe", context });
    assert.ok(!JSON.parse(discovery.content[0].text).tools.some((t) => t.name === "run_shell"));
    const result = await f.call("get_window_state", { pid: 1, window_id: 2 });
    assert.equal(result.structuredContent.snapshot_id, "s00000001");
    assert.equal(result._meta.verification, true);
    const first = f.calls.at(-1).args.arguments.session;
    await f.call("get_window_state", {}, { ...context, workspaceKey: "two" });
    assert.notEqual(first, f.calls.at(-1).args.arguments.session);
    assert.equal((await f.call("click", { session: "foreign" })).isError, true);
    assert.equal((await f.call("run_shell")).isError, true);
    assert.equal(
      (await f.call("click", {}, { ...context, runtimeScope: "subagent" })).isError,
      true,
    );
  } finally {
    await f.runtime.dispose();
  }
});

test("Driver validates batch members and cannot prompt for permissions from agent arguments", async () => {
  const f = fixture();
  try {
    assert.equal(
      (await f.call("run_steps", { steps: [{ tool: "run_shell", args: {} }] })).isError,
      true,
    );
    assert.equal(
      (await f.call("run_steps", { steps: [{ tool: "click", args: { session: "foreign" } }] }))
        .isError,
      true,
    );
    await f.call("check_permissions", { prompt: true });
    assert.equal(f.calls.at(-1).args.arguments.prompt, false);
    await f.call("run_steps", {
      steps: [{ tool: "click", args: { element_token: "s00000001:1" } }],
      observe: {},
    });
    assert.equal(f.calls.at(-1).args.name, "run_steps");
  } finally {
    await f.runtime.dispose();
  }
});

test("Closing a Driver session invalidates queued calls and disposal forbids restart", async () => {
  const f = fixture();
  await f.call("get_window_state");
  const pending = f.call("click");
  await f.runtime.closeSession(context);
  assert.equal((await pending).isError, true);
  await f.runtime.dispose();
  assert.equal((await f.call("get_window_state")).isError, true);
  assert.ok(f.hosts.every((h) => h.closed));
});

test("Driver launch is pinned to supported bundled targets and clears inherited bypass flags", () => {
  for (const platform of ["darwin", "win32", "linux"])
    for (const arch of ["arm64", "x64"]) {
      const path = resolveCuaDriverPath({ ZCODE_CUA_PLUGIN_ROOT: "/bundle" }, platform, arch);
      assert.match(path, /cua-driver(?:\.exe)?$/);
      assert.match(path, new RegExp(arch));
    }
  assert.throws(() => resolveCuaDriverPath({}, "darwin", "arm64"), /root/);
  const env = cuaDriverEnvironment({
    CUA_DRIVER_DANGEROUSLY_BYPASS_APPROVALS: "1",
    CUA_DRIVER_PERMISSION_MODE: "unrestricted",
  });
  assert.equal(env.CUA_DRIVER_DANGEROUSLY_BYPASS_APPROVALS, undefined);
  assert.equal(env.CUA_DRIVER_PERMISSION_MODE, "standard");
});

test("close during Driver startup prevents dispatch and queued work", async () => {
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const dispatched = [];
  const host = {
    closed: false,
    async call(method, args) {
      dispatched.push({ method, args });
      return {};
    },
    async dispose() {
      this.closed = true;
    },
  };
  const runtime = createCuaDriverRuntime({ startHost: () => pending });
  const first = runtime.execute({ toolName: "platform.describe", context });
  await Promise.resolve();
  const second = runtime.execute({
    toolName: "platform.call",
    arguments: { name: "click", arguments: {} },
    context,
  });
  const closing = runtime.closeSession(context);
  release(host);
  await closing;
  assert.equal((await first).isError, true);
  assert.equal((await second).isError, true);
  assert.equal(
    dispatched.some((c) => c.args?.name === "click"),
    false,
  );
  assert.equal(host.closed, true);
  await runtime.dispose();
});

test("failed startup is not retried within a request and does not poison later explicit calls", async () => {
  let attempts = 0;
  const runtime = createCuaDriverRuntime({
    startHost: async () => {
      attempts++;
      throw new Error("missing driver");
    },
  });
  const request = { toolName: "platform.describe", context };
  assert.equal((await runtime.execute(request)).isError, true);
  assert.equal(attempts, 1);
  assert.equal((await runtime.execute(request)).isError, true);
  assert.equal(attempts, 2);
  await runtime.dispose();
});

test("Wayland backend is derived from Linux session without inheriting permission bypasses", () => {
  const input = {
    WAYLAND_DISPLAY: "wayland-0",
    XDG_SESSION_TYPE: "wayland",
    CUA_DRIVER_RS_ENABLE_WAYLAND: "0",
    CUA_DRIVER_DANGEROUSLY_BYPASS_APPROVALS: "1",
  };
  const native = cuaDriverEnvironment(input, "linux");
  assert.equal(native.CUA_DRIVER_RS_ENABLE_WAYLAND, "1");
  assert.equal(native.CUA_DRIVER_PERMISSION_MODE, "standard");
  assert.equal(native.CUA_DRIVER_DANGEROUSLY_BYPASS_APPROVALS, undefined);
  assert.equal(cuaDriverEnvironment({...input, XDG_SESSION_TYPE: ""}, "linux").CUA_DRIVER_RS_ENABLE_WAYLAND, "1");
  assert.equal(cuaDriverEnvironment({...input, XDG_SESSION_TYPE: "x11"}, "linux").CUA_DRIVER_RS_ENABLE_WAYLAND, undefined);
  for (const platform of ["darwin", "win32"])
    assert.equal(cuaDriverEnvironment(input, platform).CUA_DRIVER_RS_ENABLE_WAYLAND, undefined);
});
