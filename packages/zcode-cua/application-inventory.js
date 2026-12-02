import { createCuaDriverRuntime } from "./cua-driver.js";

export function normalizeComputerApplications(response, platform = process.platform) {
  if (response?.isError || !Array.isArray(response?.structuredContent?.apps))
    throw new Error("Cua application discovery unavailable");
  const seen = new Set();
  return response.structuredContent.apps
    .flatMap((app) => {
      if (
        app.running === false ||
        !Number.isSafeInteger(app.pid) ||
        app.pid <= 0 ||
        typeof app.name !== "string" ||
        !app.name.trim() ||
        seen.has(app.pid)
      )
        return [];
      seen.add(app.pid);
      return [
        {
          name: app.name.slice(0, 256),
          pid: app.pid,
          platform,
          ...(typeof app.bundle_id === "string" ? { bundleId: app.bundle_id.slice(0, 512) } : {}),
          ...(typeof app.launch_path === "string"
            ? { executablePath: app.launch_path.slice(0, 2048) }
            : {}),
          capturedAt: Date.now(),
        },
      ];
    })
    .slice(0, 128);
}

export async function listComputerApplications({ pluginRoot, signal }) {
  const runtime = createCuaDriverRuntime({ env: { ZCODE_CUA_PLUGIN_ROOT: pluginRoot } });
  try {
    return normalizeComputerApplications(
      await runtime.execute({
        toolName: "platform.call",
        arguments: { name: "list_apps", arguments: {} },
        context: {
          workspaceKey: "application-picker",
          sessionId: "read-only",
          runtimeScope: "main",
        },
        signal,
      }),
    );
  } finally {
    await runtime.dispose();
  }
}
