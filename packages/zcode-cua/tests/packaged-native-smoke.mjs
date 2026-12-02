import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { createComputerUseRuntime } from "../index.js";

const pluginRoot = process.env.ZCODE_CUA_PLUGIN_ROOT?.trim();
if (!pluginRoot) throw new Error("ZCODE_CUA_PLUGIN_ROOT is required");
const root = resolve(pluginRoot);
const binary = resolve(
  root,
  "bin",
  `${{ darwin: "macos", win32: "windows", linux: "linux" }[process.platform]}-${process.arch}`,
  process.platform === "win32" ? "cua-driver.exe" : "cua-driver",
);
await access(binary);

const runtime = createComputerUseRuntime({
  arch: process.arch,
  env: { ZCODE_CUA_PLUGIN_ROOT: root },
  platform: process.platform,
});
const context = { workspaceKey: "package-smoke", sessionId: "protocol", runtimeScope: "main" };
try {
  const response = await runtime.execute({
    context,
    signal: AbortSignal.timeout(30_000),
    toolName: "platform.describe",
  });
  assert.notEqual(response.isError, true, response.content?.[0]?.text);
  const described = JSON.parse(response.content[0].text);
  const names = new Set(described.tools.map((tool) => tool.name));
  for (const name of ["get_window_state", "click", "list_apps"]) assert.ok(names.has(name), name);
  assert.equal(names.has("run_shell"), false);
  console.log(`[computer-use] ${process.platform}-${process.arch} native MCP handshake passed`);
} finally {
  await runtime.dispose();
}
