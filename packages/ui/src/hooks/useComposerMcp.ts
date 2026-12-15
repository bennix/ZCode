import { useEffect, useState } from "react";
import { useMcpStore } from "@/store/mcpStore.js";
import { useWorkspaceServices } from "@/hooks/useWorkspaceServices.js";

interface ToolGroup {
  name: string;
  tools: string[];
  connected: boolean;
}

export function useComposerMcp(
  workspacePath: string,
  remoteSessionId?: string,
  workspaceIdentity?: string,
) {
  const { mcpSyncService } = useWorkspaceServices(
    workspacePath,
    remoteSessionId,
    workspaceIdentity,
  );
  const [revision, setRevision] = useState(0);
  const [groups, setGroups] = useState<ToolGroup[] | "loading" | "failed">("loading");
  useEffect(() => {
    let current = true;
    const matches = () => {
      const state = useMcpStore.getState();
      return (
        (state.currentWorkspaceIdentity?.trim() || state.currentProjectPath) ===
        (workspaceIdentity?.trim() || workspacePath)
      );
    };
    async function load() {
      const loaded = await useMcpStore
        .getState()
        .ensureLoadedForWorkspace(workspacePath, mcpSyncService, workspaceIdentity);
      if (!current) return;
      // 目录读取失败不能把空配置传给 connect，避免替换工作区已有连接。
      if (!loaded || !matches()) {
        setGroups("failed");
        return;
      }
      const mcpServers = useMcpStore.getState().getEnabledMcpServersForZCode("zcode");
      const { statuses } = await mcpSyncService.listWorkspaceMcpServerStatuses({
        workspacePath,
        workspaceIdentity,
        mcpServers,
        mode: "connect",
      });
      if (!current) return;
      if (!matches()) {
        setGroups("failed");
        return;
      }
      const enabled = new Set(mcpServers.map((server) => server.name));
      const rows: ToolGroup[] = [];
      for (const [name, status] of Object.entries(statuses)) {
        // 插件工具由 CLI 合并。旧 Agent 只有数量，不能猜测工具名称。
        if (!enabled.has(name) && !status.toolNames?.length) continue;
        if (!/^[\p{L}\p{N}._:-]{1,128}$/u.test(name)) continue;
        const connected = status.status === "connected";
        rows.push({ name, connected, tools: connected ? (status.toolNames ?? []) : [] });
      }
      setGroups(
        rows.sort(
          (a, b) =>
            Number(enabled.has(b.name)) - Number(enabled.has(a.name)) ||
            a.name.localeCompare(b.name),
        ),
      );
    }
    setGroups("loading");
    void load().catch(() => {
      if (current) setGroups("failed");
    });
    return () => {
      current = false;
    };
  }, [workspacePath, workspaceIdentity, remoteSessionId, mcpSyncService, revision]);
  return { groups, refresh: () => setRevision((r) => r + 1) };
}
