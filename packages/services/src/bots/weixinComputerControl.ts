import type { IZCodeAgentService } from "../zcode-agent/zcodeAgent.js";

export const WEIXIN_COMPUTER_PLUGIN_ID = "computer-use@zcode-plugins-official";
export type WeixinComputerCommand =
  | { kind: "status" }
  | { kind: "on" }
  | { kind: "off" }
  | { kind: "stop" }
  | { kind: "task"; text: string };
export type WeixinComputerPlugins = Pick<IZCodeAgentService, "listPlugins" | "setPluginEnabled">;

export function parseWeixinComputerCommand(text: string): WeixinComputerCommand | null {
  const match = text.trim().match(/^(?:\/(?:computer|电脑)|控制电脑)(?:\s+([\s\S]*))?$/iu);
  if (!match) return null;
  const rest = match[1]?.trim() ?? "";
  if (!rest || /^(?:status|状态|帮助)$/iu.test(rest)) return { kind: "status" };
  if (/^(?:on|开启)$/iu.test(rest)) return { kind: "on" };
  if (/^(?:off|关闭)$/iu.test(rest)) return { kind: "off" };
  if (/^(?:stop|停止)$/iu.test(rest)) return { kind: "stop" };
  return { kind: "task", text: rest };
}

export const WEIXIN_COMPUTER_HELP =
  "/computer（/电脑）查询电脑控制；/computer on|off 开启或关闭当前工作区的电脑控制（与桌面共享）；/computer 打开计算器并计算 12×8 执行任务；/computer stop 停止当前任务。/status 看进度，/guide 补充要求，/continue 继续。截图可要求保存并回传实际图片。电脑须保持在线，系统权限须在桌面设置中授予。";

/** 插件服务是开关唯一所有者；这里不缓存微信专用的第二份开关。 */
export async function prepareWeixinComputerCommand(input: {
  command: Exclude<WeixinComputerCommand, { kind: "stop" }>;
  workspacePath: string;
  workspaceIdentity?: string;
  running: boolean;
  plugins?: WeixinComputerPlugins;
}): Promise<{ reply: string } | { task: string }> {
  if (input.workspaceIdentity)
    return {
      reply:
        "当前是远程项目，不能把它误当成本机桌面。请先 /wechat 切回微信本地目录，再使用 /computer。",
    };
  if (!input.plugins) return { reply: "当前 Host 未提供电脑控制服务，请在桌面版 ZenCode 中使用。" };
  const target = { workspacePath: input.workspacePath };
  if (input.command.kind === "on" || input.command.kind === "off") {
    if (input.running) return { reply: "任务正在运行，请先 /stop，再修改电脑控制开关。" };
    const enabled = input.command.kind === "on";
    const result = await input.plugins.setPluginEnabled({
      ...target,
      pluginId: WEIXIN_COMPUTER_PLUGIN_ID,
      enabled,
      scope: "workspace",
    });
    if (result.enabled !== enabled) throw new Error("电脑控制开关未生效，请检查桌面插件设置");
    return {
      reply: `当前工作区电脑控制已${enabled ? "开启" : "关闭"}：${input.workspacePath}\n此设置与桌面共享；没有改变模型、系统权限或自动批准模式。\n${WEIXIN_COMPUTER_HELP}`,
    };
  }
  const { plugins } = await input.plugins.listPlugins(target);
  const enabled = plugins.some(
    (plugin) => plugin.id === WEIXIN_COMPUTER_PLUGIN_ID && plugin.enabled,
  );
  if (input.command.kind === "status")
    return {
      reply: `当前工作区：${input.workspacePath}\n电脑控制：${enabled ? "已开启（系统权限另行检查）" : "未开启"}\n${WEIXIN_COMPUTER_HELP}`,
    };
  if (!enabled)
    return {
      reply: "当前工作区电脑控制未开启。请先发送 /computer on，再发送 /computer 和具体要求。",
    };
  return { task: input.command.text };
}

export function weixinComputerTaskPrompt(task: string): string {
  return (
    "请通过已启用的 computer-use 技能和内置 Cua Driver，在运行 ZenCode 的电脑上完成以下用户任务。复用当前模型与既有权限，不绕过系统授权；未知执行结果先观察，不能盲目重复操作。用户要求截图时，使用真实 Driver 返回的图片字节保存到当前工作目录，再用 SendWeixinFile 按本会话可信投递目标回传实际文件；不要调用生图模型代替截图。完成时说明验证结果；不能完成则报告实际阻碍。\n\n用户任务：\n" +
    task
  );
}
