import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { createComputerUseRuntime } from "../index.js";
import { fixtureElement } from "./driver-fixture-helpers.mjs";
if (process.platform !== "darwin") throw new Error("Requires macOS GUI session");
const directory = await mkdtemp(join(tmpdir(), "zencode-cua-gui-"));
const binary = join(directory, "fixture");
const ready = join(directory, "ready");
const output = join(directory, "output");
const runtime = createComputerUseRuntime({
  env: {
    ZCODE_CUA_PLUGIN_ROOT: resolve(
      process.env.ZCODE_CUA_PLUGIN_ROOT || "apps/zcode-cli/packages/zcode-cua-plugin",
    ),
  },
});
const context = { workspaceKey: "isolated-gui-test", sessionId: "fixture", runtimeScope: "main" };
let fixture;
async function call(name, args) {
  const result = await runtime.execute({
    toolName: "platform.call",
    arguments: { name, arguments: args },
    context,
  });
  assert.notEqual(result.isError, true, JSON.stringify(result));
  return result;
}
async function waitFile(path) {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      return await readFile(path, "utf8");
    } catch {
      await delay(100);
    }
  }
  throw new Error("Fixture file not produced");
}
try {
  await promisify(execFile)("swiftc", [
    fileURLToPath(new URL("fixtures/driver-window.swift", import.meta.url)),
    "-o",
    binary,
  ]);
  fixture = spawn(binary, [ready, output], { stdio: "ignore" });
  const [pid, window_id] = (await waitFile(ready)).split(",").map(Number);
  const target = { pid, window_id };
  const before = await call("get_window_state", {
    ...target,
    tree_format: "elements",
    include_screenshot: false,
  });
  await call("set_value", {
    ...target,
    element_token: fixtureElement(before, "ZenCodeInput"),
    value: "ZenCode Driver OK",
  });
  const after = await call("get_window_state", {
    ...target,
    tree_format: "elements",
    include_screenshot: false,
  });
  await call("click", { ...target, element_token: fixtureElement(after, "ZenCodeConfirm") });
  assert.equal(await waitFile(output), "ZenCode Driver OK");
  console.log(
    "Cua Driver macOS GUI E2E passed: observe → set value → observe → click → file assertion",
  );
} finally {
  await runtime.dispose();
  fixture?.kill();
  await rm(directory, { recursive: true, force: true });
}
