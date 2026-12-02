import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { McpHost } from "./mcp-transport.js";

const READ = new Set([
  "check_permissions",
  "list_apps",
  "list_windows",
  "get_window_state",
  "get_desktop_state",
  "verify_state",
  "get_guide",
]);
const ACTION = new Set([
  "launch_app",
  "click",
  "double_click",
  "right_click",
  "set_value",
  "type_text",
  "press_key",
  "hotkey",
  "scroll",
  "drag",
  "move_cursor",
  "invoke_menu",
  "activate_window",
  "move_window",
  "resize_window",
]);
const BATCH = new Set([
  "click",
  "double_click",
  "right_click",
  "set_value",
  "type_text",
  "press_key",
  "hotkey",
  "scroll",
  "drag",
  "move_cursor",
]);
const allowed = (name) => READ.has(name) || ACTION.has(name) || name === "run_steps";
const result = (value, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  isError,
});
const keyOf = (context) =>
  `${context.workspaceKey}\0${context.remoteSessionId ?? ""}\0${context.sessionId}`;

export function resolveCuaDriverPath(env, platform, arch) {
  if (env.ZCODE_CUA_DEV_MODE === "1" && env.ZCODE_CUA_EXECUTOR_PATH?.trim())
    return env.ZCODE_CUA_EXECUTOR_PATH.trim();
  const directory = { darwin: "macos", win32: "windows", linux: "linux" }[platform];
  if (!directory || !["arm64", "x64"].includes(arch))
    throw new Error(`Unsupported Cua Driver target: ${platform}/${arch}`);
  if (!env.ZCODE_CUA_PLUGIN_ROOT) throw new Error("Cua Driver packaged plugin root is unavailable");
  return resolve(
    env.ZCODE_CUA_PLUGIN_ROOT,
    "bin",
    `${directory}-${arch}`,
    platform === "win32" ? "cua-driver.exe" : "cua-driver",
  );
}

export function cuaDriverEnvironment(env, platform = process.platform) {
  // 修复依据：宿主环境中的旁路开关不能悄悄改变 ZenCode 已有的权限边界。
  const clean = { ...process.env, ...env };
  for (const key of Object.keys(clean)) if (key.startsWith("CUA_DRIVER_")) delete clean[key];
  // 上游原生 Wayland 后端需显式选择；清除外部旁路开关后，仅按真实桌面会话恢复此平台选项。
  const sessionType = clean.XDG_SESSION_TYPE?.trim().toLowerCase();
  const nativeWayland = platform === "linux" && sessionType !== "x11" &&
    (sessionType === "wayland" || Boolean(clean.WAYLAND_DISPLAY?.trim()));
  return {
    ...clean,
    ...(nativeWayland ? { CUA_DRIVER_RS_ENABLE_WAYLAND: "1" } : {}),
    CUA_DRIVER_EMBEDDED: "1",
    CUA_DRIVER_PERMISSION_MODE: "standard",
  };
}

export function createCuaDriverRuntime({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  startHost,
} = {}) {
  const sessions = new Map();
  let disposed = false;
  const start =
    startHost ??
    (() =>
      McpHost.start(resolveCuaDriverPath(env, platform, arch), cuaDriverEnvironment(env, platform), {
        args: ["mcp", "--direct", "--embedded"],
        protocolVersion: "2025-06-18",
        replaceEnv: true,
      }));

  function acquire(context) {
    if (disposed) throw new Error("Cua Driver runtime is disposed");
    const key = keyOf(context);
    let session = sessions.get(key);
    if (!session) {
      session = {
        id: `zencode-${randomUUID()}`,
        closed: false,
        tail: Promise.resolve(),
        host: undefined,
        tools: undefined,
      };
      sessions.set(key, session);
    }
    return session;
  }

  async function ready(session) {
    session.host ??= start();
    const host = await session.host;
    if (session.closed || disposed) {
      await host.dispose();
      throw new Error("Cua Driver session ended during startup");
    }
    if (!session.tools) {
      const tools = [];
      let cursor;
      let pages = 0;
      do {
        const page = await host.call(
          "tools/list",
          cursor ? { cursor } : {},
          AbortSignal.timeout(10000),
        );
        tools.push(...(page.tools ?? []).filter((tool) => allowed(tool.name)));
        cursor = page.nextCursor;
        if (++pages > 16 || tools.length > 256)
          throw new Error("Cua Driver tool catalog exceeds limit");
      } while (cursor);
      session.tools = new Map(tools.map((tool) => [tool.name, tool]));
    }
    return host;
  }

  async function close(session) {
    session.closed = true;
    if (session.host)
      await session.host
        .then(async (host) => {
          if (!host.closed)
            await host
              .call(
                "tools/call",
                { name: "end_session", arguments: { session: session.id } },
                AbortSignal.timeout(2000),
              )
              .catch(() => undefined);
          await host.dispose();
        })
        .catch(() => undefined);
  }

  const runtime = {
    async execute({ toolName, arguments: args, context, signal }) {
      let session;
      try {
        if (context.runtimeScope !== "main")
          throw new Error("Computer Use is unavailable in subagent");
        if (toolName === "stop_computer_control") {
          await runtime.closeSession(context);
          return result({ stopped: true });
        }
        if (!["platform.describe", "platform.call", "permissions.check"].includes(toolName))
          throw new Error("Use platform.describe and platform.call for Cua Driver");
        if (signal?.aborted) throw signal.reason;
        session = acquire(context);
        const operation = session.tail.then(async () => {
          if (session.closed || disposed || signal?.aborted)
            throw new Error("Cua Driver session ended before queued call");
          const host = await ready(session);
          if (session.closed || disposed || signal?.aborted)
            throw new Error("Cua Driver call cancelled before dispatch");
          if (toolName === "platform.describe") {
            const names = args?.names;
            if (
              names !== undefined &&
              (!Array.isArray(names) || names.some((name) => typeof name !== "string"))
            )
              throw new Error("Tool names must be a string array");
            return result({
              backend: "trycua/cua-driver",
              platform,
              tools: [...session.tools.values()].filter(
                (tool) => !names || names.includes(tool.name),
              ),
            });
          }
          const name = toolName === "permissions.check" ? "check_permissions" : args?.name;
          if (!allowed(name) || !session.tools.has(name))
            throw new Error(`Unsupported Cua Driver tool: ${String(name)}`);
          const input = toolName === "permissions.check" ? {} : args?.arguments;
          validateInput(name, input);
          const parameters = { ...input };
          if (name === "check_permissions") parameters.prompt = false;
          if (session.tools.get(name).inputSchema?.properties?.session)
            parameters.session = session.id;
          // 保留 Driver 的 structuredContent、校验证据和图片，不能仅取第一段文字。
          return await host.call(
            "tools/call",
            { name, arguments: parameters },
            signal
              ? AbortSignal.any([signal, AbortSignal.timeout(60000)])
              : AbortSignal.timeout(60000),
          );
        });
        session.tail = operation.catch(() => undefined);
        return await operation;
      } catch (error) {
        if (
          session &&
          (signal?.aborted ||
            (await session.host?.then(
              (host) => host.closed,
              () => true,
            )))
        ) {
          // 启动失败要释放失败的 Promise；旧请求的迟到失败不能删除同名的新会话。
          if (sessions.get(keyOf(context)) === session) sessions.delete(keyOf(context));
          await close(session);
        }
        return result(
          {
            error: error instanceof Error ? error.message : String(error),
            recovery:
              "Observe current state before attempting another action; do not automatically replay.",
          },
          true,
        );
      }
    },
    async closeSession(context) {
      const key = keyOf(context);
      const session = sessions.get(key);
      sessions.delete(key);
      if (session) await close(session);
    },
    async dispose() {
      disposed = true;
      const active = [...sessions.values()];
      sessions.clear();
      await Promise.all(active.map(close));
    },
  };
  return runtime;
}

function validateInput(name, input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Cua Driver arguments must be an object");
  if ("session" in input) throw new Error("Cua Driver session is owned by ZenCode");
  if (name !== "run_steps") return;
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > 64)
    throw new Error("Cua Driver batch requires 1–64 steps");
  for (const step of input.steps) {
    if (
      !step ||
      !BATCH.has(step.tool) ||
      Object.keys(step).some((key) => !["tool", "args"].includes(key))
    )
      throw new Error("Unsupported Cua Driver batch step; use {tool,args}");
    validateInput(step.tool, step.args);
  }
  if (input.observe !== undefined) validateInput("get_window_state", input.observe);
}
