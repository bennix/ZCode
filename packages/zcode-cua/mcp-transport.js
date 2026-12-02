import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
const MAX_LINE_BYTES = 24 * 1024 * 1024;

export class McpHost {
  static async start(executable, env, options = {}) {
    // 修复依据：原生执行器必须进入 runtime 指定的图形会话；否则 Wayland 的
    // DISPLAY、D-Bus 等变量只用于定位二进制，子进程仍连接父进程的会话。
    const child = spawn(executable, options.args ?? ["mcp"], {
      stdio: ["pipe", "pipe", "pipe"],
      env: options.replaceEnv ? env : { ...process.env, ...env },
    });
    const host = new McpHost(child);
    try {
      const initialized = await host.call(
        "initialize",
        {
          protocolVersion: options.protocolVersion ?? "2024-11-05",
          capabilities: {},
          clientInfo: { name: "zencode", version: "0.7.0" },
        },
        AbortSignal.timeout(10000),
      );
      if (options.protocolVersion && initialized?.protocolVersion !== options.protocolVersion)
        throw new Error("Cua Driver MCP version mismatch");
      host.write({ jsonrpc: "2.0", method: "notifications/initialized" });
      return host;
    } catch (error) {
      await host.dispose();
      throw error;
    }
  }

  constructor(child) {
    this.child = child;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = "";
    this.decoder = new StringDecoder("utf8");
    this.closed = false;
    child.stdout.on("data", (chunk) => this.onData(chunk));
    child.on("error", (error) => this.fail(error));
    child.on("exit", (code, signal) =>
      this.fail(
        new Error(
          `Computer Use native executor exited${code === null ? "" : ` with code ${code}`}${signal ? ` (${signal})` : ""}`,
        ),
      ),
    );
    // 修复依据：原生进程在 initialize 前退出时，stdin.write 的 EPIPE 是异步 error 事件；不接收会使整个 Agent 崩溃。
    child.stdin.on("error", (error) => this.fail(error));
    child.stderr.on("data", () => {});
  }

  onData(chunk) {
    this.buffer += this.decoder.write(chunk);
    if (Buffer.byteLength(this.buffer) > MAX_LINE_BYTES) {
      this.fail(new Error("Computer Use MCP response exceeded limit"));
      return;
    }
    for (let end = this.buffer.indexOf("\n"); end >= 0; end = this.buffer.indexOf("\n")) {
      const line = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 1);
      try {
        const message = JSON.parse(line);
        const pending = this.pending.get(message.id);
        if (!pending) continue;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message ?? "MCP request failed"));
        else pending.resolve(message.result);
      } catch (error) {
        this.fail(error);
        return;
      }
    }
  }

  write(message) {
    if (this.closed) throw new Error("Computer Use native executor has exited");
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  async call(method, params, signal) {
    if (this.closed) throw new Error("Computer Use native executor has exited");
    const id = this.nextId++;
    return await new Promise((resolveCall, rejectCall) => {
      const abort = () => this.fail(new Error("Computer Use call cancelled"));
      const finish = (ok, value) => {
        signal?.removeEventListener("abort", abort);
        if (ok) resolveCall(value);
        else rejectCall(value);
      };
      this.pending.set(id, {
        resolve: (value) => finish(true, value),
        reject: (error) => finish(false, error),
      });
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.child.kill();
  }

  async dispose() {
    this.fail(new Error("Computer Use native executor disposed"));
  }
}
