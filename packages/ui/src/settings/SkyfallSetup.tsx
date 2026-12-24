import { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useMcpStore } from "@/store/mcpStore.js";
import { connectSkyfall } from "./skyfall.js";
import type { IPlatformService, McpSource } from "@zcode/shared";

export function SkyfallSetup({
  bridge,
  workspaceKey,
  source,
  existing,
}: {
  bridge: NonNullable<IPlatformService["builtinSkyfall"]>;
  workspaceKey: string;
  source: McpSource;
  existing: boolean;
}) {
  const { intl } = useZCodeIntl();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const current = useRef(false);
  useEffect(() => {
    let active = true;
    current.current = true;
    void bridge("check")
      .then((path) => {
        if (active) setAvailable(Boolean(path));
      })
      .catch(() => {
        if (active) setAvailable(false);
      });
    return () => {
      active = false;
      current.current = false;
    };
  }, [bridge]);
  if (!available)
    return (
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({
          id: available === null ? "common.loading" : "settings.skyfall.unsupported",
        })}
      </p>
    );
  async function enable() {
    setBusy(true);
    setFailed(false);
    try {
      await connectSkyfall(
        () => bridge("open"),
        () => {
          const state = useMcpStore.getState();
          return (
            current.current &&
            !existing &&
            state.isConfigLoaded &&
            (state.currentWorkspaceIdentity?.trim() || state.currentProjectPath) === workspaceKey &&
            !state.servers.some((server) => server.name.toLowerCase() === "skyfall")
          );
        },
        (config) => useMcpStore.getState().addScopedMcpServer(source, "skyfall", config),
      );
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
      <Button type="button" disabled={busy} variant="outline" onClick={() => void enable()}>
        {intl.formatMessage({
          id: busy
            ? "settings.mcp.skyfall.preparing"
            : existing
              ? "settings.mcp.skyfall.open"
              : "settings.mcp.skyfall.enable",
        })}
      </Button>
      <p className="min-w-48 flex-1 text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.mcp.skyfall.hint" })}
      </p>
      {failed && (
        <p role="alert" className="text-ui-base text-destructive">
          {intl.formatMessage({ id: "settings.mcp.skyfall.error" })}
        </p>
      )}
    </div>
  );
}
