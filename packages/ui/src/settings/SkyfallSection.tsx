import { useEffect, useState } from "react";
import type { RemoteTarget } from "@zcode/shared";
import { usePlatform } from "@/hooks/usePlatform.js";
import { useWorkspaceServices } from "@/hooks/useWorkspaceServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useMcpStore } from "@/store/mcpStore.js";
import { resolveComputerUseAvailability } from "./computerUseAvailability.js";
import { SkyfallSetup } from "./SkyfallSetup.js";

export function SkyfallSection(props: {
  workspacePath?: string | null;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  remoteTarget?: RemoteTarget;
}) {
  const { intl } = useZCodeIntl();
  const platform = usePlatform();
  const { workspacePath, workspaceIdentity } = props;
  const local =
    resolveComputerUseAvailability({
      ...props,
      isDesktop: platform.isDesktopRuntime,
      isMacDesktop: true,
    }).kind === "local-macos";
  if (!local || !workspacePath)
    return (
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.skyfall.local" })}
      </p>
    );
  if (!platform.builtinSkyfall)
    return <p>{intl.formatMessage({ id: "settings.skyfall.unsupported" })}</p>;
  const key = workspaceIdentity?.trim() || workspacePath;
  return (
    <LocalSkyfall
      key={key}
      path={workspacePath}
      identity={workspaceIdentity}
      workspaceKey={key}
      bridge={platform.builtinSkyfall}
    />
  );
}

function LocalSkyfall({
  path,
  identity,
  workspaceKey,
  bridge,
}: {
  path: string;
  identity?: string;
  workspaceKey: string;
  bridge: React.ComponentProps<typeof SkyfallSetup>["bridge"];
}) {
  const { intl } = useZCodeIntl();
  const services = useWorkspaceServices(path, undefined, identity);
  const [failed, setFailed] = useState(false);
  const ready = useMcpStore(
    (s) =>
      s.isConfigLoaded &&
      (s.currentWorkspaceIdentity?.trim() || s.currentProjectPath) === workspaceKey,
  );
  const server = useMcpStore((s) =>
    s.servers.find((item) => item.name.toLowerCase() === "skyfall"),
  );
  useEffect(() => {
    let active = true;
    void useMcpStore
      .getState()
      .ensureLoadedForWorkspace(path, services.mcpSyncService, identity)
      .then((ok) => {
        if (active) setFailed(!ok);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [path, identity, services.mcpSyncService]);
  if (!ready)
    return (
      <p>{intl.formatMessage({ id: failed ? "settings.skyfall.loadError" : "common.loading" })}</p>
    );
  return (
    <div className="space-y-4">
      <p role="status" className="text-ui-base font-medium">
        {intl.formatMessage({
          id: !server
            ? "settings.skyfall.missing"
            : !server.enabled
              ? "settings.mcp.plugin.disabled"
              : `settings.mcp.status.${server.status ?? "unknown"}Reason`,
        })}
      </p>
      <SkyfallSetup
        workspaceKey={workspaceKey}
        bridge={bridge}
        source="zcodeagentmcp"
        existing={Boolean(server)}
      />
      <p className="text-ui-base text-foreground-subtle">
        {intl.formatMessage({ id: "settings.skyfall.guide" })}
      </p>
    </div>
  );
}
