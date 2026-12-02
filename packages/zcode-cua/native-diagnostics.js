import { resolveCuaDriverPath, createCuaDriverRuntime } from "./cua-driver.js";

export function resolveMacComputerUseExecutablePath(pluginRoot, arch = process.arch) {
  return resolveCuaDriverPath({ ZCODE_CUA_PLUGIN_ROOT: pluginRoot }, "darwin", arch);
}

export async function readMacComputerUseDoctor({ pluginRoot, arch = process.arch, signal } = {}) {
  const runtime = createCuaDriverRuntime({
    env: { ZCODE_CUA_PLUGIN_ROOT: pluginRoot },
    platform: "darwin",
    arch,
  });
  try {
    const response = await runtime.execute({
      toolName: "permissions.check",
      context: { workspaceKey: "permission-check", sessionId: "read-only", runtimeScope: "main" },
      signal,
    });
    const report = response.structuredContent;
    if (
      response.isError ||
      typeof report?.accessibility !== "boolean" ||
      typeof report?.screen_recording !== "boolean"
    )
      throw new Error("Cua Driver permission diagnosis unavailable");
    // 只读 preflight 不证明抓屏成功或屏幕未锁定；不要把未测量的状态写成成功。
    return {
      permissions: {
        accessibility: report.accessibility,
        screenRecording: report.screen_recording,
      },
    };
  } finally {
    await runtime.dispose();
  }
}
