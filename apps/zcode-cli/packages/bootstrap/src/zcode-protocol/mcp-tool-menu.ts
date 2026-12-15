import type { McpServerConfig, McpServerStatus, McpToolDescriptor } from "@zcode/contracts";
import { zcodeMcpToolNameSchema, type ZCodeMcpListResult } from "@zcode/shared";

// 连接池可能保留上一个工作区的服务。只对本次配置和连接快照的交集提供工具名。
export function projectMcpToolMenu(
  statuses: Record<string, McpServerStatus>,
  configured: Record<string, McpServerConfig>,
  tools: readonly McpToolDescriptor[],
): ZCodeMcpListResult["statuses"] {
  const names = new Map<string, Set<string>>();
  for (const [name, config] of Object.entries(configured)) {
    if (config.enabled !== false && statuses[name]?.status === "connected")
      names.set(name, new Set());
  }
  for (const { serverName, toolName } of tools) {
    const group = names.get(serverName);
    if (group && group.size < 128 && zcodeMcpToolNameSchema.safeParse(toolName).success)
      group.add(toolName);
  }
  const result: ZCodeMcpListResult["statuses"] = { ...statuses };
  for (const [name, items] of names) result[name] = { ...statuses[name], toolNames: [...items] };
  return result;
}
