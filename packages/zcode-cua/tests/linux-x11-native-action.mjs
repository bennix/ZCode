import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import { createComputerUseRuntime } from "../index.js";

if (process.platform !== "linux" || !process.env.DISPLAY)
  throw new Error("Run this test in a Linux X11 session (for example, xvfb-run)");
const pluginRoot = process.env.ZCODE_CUA_PLUGIN_ROOT?.trim();
if (!pluginRoot) throw new Error("ZCODE_CUA_PLUGIN_ROOT is required");

const run = promisify(execFile);
const calculator = spawn("xcalc", [], { stdio: "ignore" });
const runtime = createComputerUseRuntime({
  arch: process.arch,
  env: { ...process.env, ZCODE_CUA_PLUGIN_ROOT: resolve(pluginRoot) },
  platform: "linux",
});
const context = { workspaceKey: "native-x11-smoke", sessionId: "calculator", runtimeScope: "main" };

async function windowGeometry() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const found = await run("xdotool", ["search", "--onlyvisible", "--class", "XCalc"]);
      const windowId = found.stdout.trim().split("\n")[0];
      const geometry = await run("xdotool", ["getwindowgeometry", "--shell", windowId]);
      const values = Object.fromEntries(
        geometry.stdout
          .trim()
          .split("\n")
          .map((line) => line.split("=")),
      );
      if (Number(values.WIDTH) > 100 && Number(values.HEIGHT) > 100) return values;
    } catch {
      await delay(100);
    }
  }
  throw new Error("xcalc did not open on the X11 display");
}

async function call(name, args) {
  const response = await runtime.execute({
    toolName: "platform.call",
    arguments: { name, arguments: args },
    context,
    signal: AbortSignal.timeout(30000),
  });
  assert.notEqual(response.isError, true, response.content?.[0]?.text);
  return response;
}
try {
  const geometry = await windowGeometry();
  const target = { pid: calculator.pid, window_id: Number(geometry.WINDOW) };
  const before = await call("get_window_state", target);
  const beforeImage = before.content.find((item) => item.type === "image")?.data;
  assert.ok(beforeImage, "Cua Driver must capture the fixture before coordinate input");
  await call("click", {
    ...target,
    x: Math.round(Number(geometry.WIDTH) * 0.31),
    y: Math.round(Number(geometry.HEIGHT) * 0.725),
  });
  const after = await call("get_window_state", target);
  const afterImage = after.content.find((item) => item.type === "image")?.data;
  assert.ok(afterImage);
  assert.notEqual(afterImage, beforeImage, "xcalc display must change after input");
  console.log("[computer-use] Cua Driver Linux X11 capture and click passed");
} finally {
  await runtime.dispose();
  calculator.kill();
}
