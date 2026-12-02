/** 模块在宿主 realm 加载；bridge 必须从调用方 REPL 的 globals 显式传入。 */
export function setupComputerUseRuntime({ globals }) {
  const bridge = globals[Symbol.for("zcode.node-repl.computer-use-bridge")];
  if (!bridge) throw new Error("Computer Use bridge is unavailable in this node_repl session");
  bridge.assertAvailable();
  const nodeRepl = globals.nodeRepl;

  async function call(method, params = {}, raw = false) {
    const result = await bridge.call(method, params);
    nodeRepl.emitStructuredResult(result);
    if (raw) return result;
    const first = result.content?.find((item) => item.type === "text");
    return first ? JSON.parse(first.text) : result;
  }

  return Object.freeze({
    permissions: () => call("permissions.check", {}, true),
    platformTools: (names) => call("platform.describe", { names }),
    platformCall: (name, args = {}) => call("platform.call", { name, arguments: args }, true),
    stop: () => call("stop_computer_control"),
  });
}
