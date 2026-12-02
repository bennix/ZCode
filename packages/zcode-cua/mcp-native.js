import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { resolve } from "node:path";
import { McpHost } from "./mcp-transport.js";

const READ_TOOLS = new Set([
  "list_apps",
  "list_windows",
  "focused_window",
  "get_app_state",
  "screenshot",
  "doctor",
]);
const ACTION_TOOLS = new Set([
  "click",
  "perform_secondary_action",
  "scroll",
  "drag",
  "type_text",
  "press_key",
  "set_value",
  "perform_action",
  "activate_window",
  "move_window",
  "resize_window",
]);
const OBSERVATION_LEASE_MS = 120_000;
const COORDINATE_TOOLS = new Set(["click", "scroll", "drag"]);
const COORDINATE_FIELDS = [
  "x",
  "y",
  "from_x",
  "from_y",
  "to_x",
  "to_y",
  "start_x",
  "start_y",
  "end_x",
  "end_y",
];
const TARGET_FIELDS = [
  "app",
  "app_name_or_bundle_identifier",
  "window_id",
  "pid",
  "app_id",
  "wm_class",
  "title",
  "tty",
  "terminal_pid",
  "terminal_command",
  "terminal_cwd",
];

export function assertLinuxGlibcCompatible(version) {
  if (typeof version !== "string") return;
  const match = /^(\d+)\.(\d+)/.exec(version);
  if (!match) return;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major < 2 || (major === 2 && minor < 39))
    throw new Error(`Computer Use Linux executor requires glibc 2.39 or newer (found ${version})`);
}

export function createMcpNativeRuntime({ env, platform, arch }) {
  const sessions = new Map();
  const starting = new Map();
  const admissionTails = new Map();
  const generations = new Map();
  let disposed = false;
  const platformDir = platform === "win32" ? "windows" : "linux";
  const filename = platform === "win32" ? "open-computer-use.exe" : "computer-use-linux";
  const executable =
    env.ZCODE_CUA_DEV_MODE === "1" && env.ZCODE_CUA_EXECUTOR_PATH?.trim()
      ? env.ZCODE_CUA_EXECUTOR_PATH.trim()
      : env.ZCODE_CUA_PLUGIN_ROOT
        ? resolve(env.ZCODE_CUA_PLUGIN_ROOT, "bin", `${platformDir}-${arch}`, filename)
        : "";

  async function getSession(context) {
    if (disposed) throw new Error("Computer Use runtime is disposed");
    const key = `${context.workspaceKey}\0${context.remoteSessionId ?? ""}\0${context.sessionId}`;
    const generation = generations.get(key) ?? 0;
    let session = sessions.get(key);
    if (session?.host.closed) {
      sessions.delete(key);
      session = undefined;
    }
    if (!session) {
      if (!executable) throw new Error("Computer Use native executor is unavailable");
      if (platform === "linux" && process.platform === "linux")
        assertLinuxGlibcCompatible(process.report?.getReport?.()?.header?.glibcVersionRuntime);
      await access(executable);
      let pending = starting.get(key);
      if (!pending) {
        pending = McpHost.start(executable, env).finally(() => starting.delete(key));
        starting.set(key, pending);
      }
      const host = await pending;
      if (disposed || (generations.get(key) ?? 0) !== generation || host.closed) {
        await host.dispose();
        throw new Error("Computer Use session ended during startup");
      }
      if (sessions.has(key)) {
        return sessions.get(key);
      }
      session = { host, observation: undefined, tail: Promise.resolve() };
      sessions.set(key, session);
    }
    return session;
  }

  return {
    async execute({ toolName, arguments: args, context, signal }) {
      try {
        if (context.runtimeScope !== "main")
          throw new Error("Computer Use is unavailable in subagent");
        if (toolName === "stop_computer_control") {
          await this.closeSession(context);
          return result({ stopped: true });
        }
        if (toolName !== "platform.describe" && toolName !== "platform.call")
          throw new Error(`Unsupported Computer Use method: ${toolName}`);
        if (signal?.aborted) throw signal.reason;
        const key = `${context.workspaceKey}\0${context.remoteSessionId ?? ""}\0${context.sessionId}`;
        const generation = generations.get(key) ?? 0;
        // 修复依据：首次并发请求的 access/start 是异步的；先占位，避免它们
        // 完成顺序改变 snapshot 的观察与动作顺序。
        const previousAdmission = admissionTails.get(key) ?? Promise.resolve();
        let releaseAdmission;
        const admission = new Promise((resolveAdmission) => {
          releaseAdmission = resolveAdmission;
        });
        admissionTails.set(key, admission);
        let session;
        let operation;
        try {
          await previousAdmission;
          if (signal?.aborted) throw signal.reason;
          if (disposed || (generations.get(key) ?? 0) !== generation)
            throw new Error("Computer Use session ended before queued call");
          session = await getSession(context);
          // 修复依据：MCP 允许并发响应乱序；会话快照与元素索引必须按入队顺序更新。
          operation = session.tail.then(async () => {
            if (signal?.aborted) throw signal.reason;
            if (
              session.host.closed ||
              (generations.get(key) ?? 0) !== generation ||
              sessions.get(key) !== session
            )
              throw new Error("Computer Use session ended before queued call");
            if (toolName === "platform.describe") {
              const listed = await session.host.call("tools/list", {}, signal);
              return result({
                platform,
                tools: (listed.tools ?? []).filter(
                  (tool) => READ_TOOLS.has(tool.name) || ACTION_TOOLS.has(tool.name),
                ),
              });
            }
            const name = args?.name;
            if (!READ_TOOLS.has(name) && !ACTION_TOOLS.has(name))
              throw new Error(`Unsupported Computer Use tool: ${String(name)}`);
            const input = args?.arguments;
            if (!input || typeof input !== "object" || Array.isArray(input))
              throw new Error("Computer Use tool arguments must be an object");
            if (name === "get_app_state") session.observation = undefined;
            let actionInput = input;
            if (ACTION_TOOLS.has(name)) {
              const observation = session.observation;
              if (!observation || args.snapshotId !== observation.id)
                throw new Error("Computer Use action requires the current observation snapshot");
              // 修复：当前 id 不能证明目标、时效或截图存在；旧观察不能驱动其他应用或盲点坐标。
              if (performance.now() - observation.capturedAt >= OBSERVATION_LEASE_MS) {
                session.observation = undefined;
                throw new Error("Computer Use observation expired; observe the app again");
              }
              for (const field of [...TARGET_FIELDS, "window_title"]) {
                const observedField = field === "window_title" ? "title" : field;
                if (
                  input[field] !== undefined &&
                  input[field] !== observation.target[observedField]
                )
                  throw new Error(
                    "Computer Use action must target the observed app; observe it again",
                  );
              }
              if (
                COORDINATE_TOOLS.has(name) &&
                (name === "drag" ||
                  COORDINATE_FIELDS.some((field) => input[field] !== undefined)) &&
                !observation.hasScreenshot
              )
                throw new Error(
                  "Computer Use coordinate action requires an observation screenshot",
                );
              // Linux 的应用名只限定 AX 树，动作接口不接受该字段；不跨平台注入参数。
              actionInput =
                platform === "win32" && observation.target.app !== undefined
                  ? { ...input, app: observation.target.app }
                  : input;
              session.observation = undefined;
            }
            const called = await session.host.call(
              "tools/call",
              { name, arguments: actionInput },
              signal,
            );
            if (called.isError) return { content: called.content ?? [], isError: true };
            if (name === "get_app_state") {
              session.observation = {
                id: randomUUID(),
                target: Object.fromEntries(
                  TARGET_FIELDS.filter((field) => input[field] !== undefined).map((field) => [
                    field,
                    input[field],
                  ]),
                ),
                capturedAt: performance.now(),
                hasScreenshot: (called.content ?? []).some(
                  (item) =>
                    item.type === "image" && typeof item.data === "string" && item.data.length > 0,
                ),
              };
              return appendSnapshot(called, session.observation.id);
            }
            return { content: called.content ?? [] };
          });
          session.tail = operation.catch(() => undefined);
        } finally {
          releaseAdmission();
          if (admissionTails.get(key) === admission) admissionTails.delete(key);
        }
        return await operation;
      } catch (error) {
        if (signal?.aborted) await this.closeSession(context);
        return result({ error: error instanceof Error ? error.message : String(error) }, true);
      }
    },
    async closeSession(context) {
      const key = `${context.workspaceKey}\0${context.remoteSessionId ?? ""}\0${context.sessionId}`;
      generations.set(key, (generations.get(key) ?? 0) + 1);
      const session = sessions.get(key);
      sessions.delete(key);
      const pending = starting.get(key);
      if (pending) await pending.then((host) => host.dispose()).catch(() => undefined);
      if (session) await session.host.dispose();
    },
    async dispose() {
      disposed = true;
      const active = [...sessions.values()];
      sessions.clear();
      await Promise.all(
        [...starting.values()].map((pending) =>
          pending.then((host) => host.dispose()).catch(() => undefined),
        ),
      );
      await Promise.all(active.map((session) => session.host.dispose()));
    },
  };
}

function result(value, isError = false) {
  return { content: [{ type: "text", text: JSON.stringify(value) }], isError };
}

function appendSnapshot(value, snapshotId) {
  return {
    content: [
      ...(value.content ?? []),
      { type: "text", text: JSON.stringify({ zcodeSnapshotId: snapshotId }) },
    ],
  };
}
