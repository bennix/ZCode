import { useRef, useState } from "react";
import { Plug, RefreshCw, Settings2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useComposerMcp } from "@/hooks/useComposerMcp.js";
import { setPendingSettingsSectionIntent } from "@/lib/settingsNavigation.js";
import { useTabStore } from "@/store/TabStoreProvider.js";

interface Props {
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  insert: (value: string) => void;
}

export function ComposerMcp(props: Props) {
  const { intl } = useZCodeIntl();
  const [open, setOpen] = useState(false);
  const inserted = useRef(false);
  const title = intl.formatMessage({ id: "chat.mcp.title" });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          title={title}
          aria-label={title}
          data-testid="composer-mcp"
        >
          <Plug className="size-3.5" />
          MCP
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={12}
        aria-label={title}
        data-testid="mcp-tools"
        className="w-80 max-w-[calc(100vw-24px)] max-h-[min(28rem,var(--radix-popover-content-available-height))] gap-2"
        onCloseAutoFocus={(event) => {
          if (inserted.current) {
            event.preventDefault();
            inserted.current = false;
          }
        }}
      >
        {open && (
          <ToolList
            {...props}
            insert={(value) => {
              inserted.current = true;
              setOpen(false);
              props.insert(value);
            }}
            close={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function ToolList({
  workspacePath,
  workspaceIdentity,
  remoteSessionId,
  insert,
  close,
}: Props & { close: () => void }) {
  const { intl } = useZCodeIntl();
  const { groups, refresh } = useComposerMcp(workspacePath, remoteSessionId, workspaceIdentity);
  const settings = useTabStore((s) => s.openSettingsTab);
  const t = (id: string) => intl.formatMessage({ id: "chat.mcp." + id });
  return (
    <>
      <div className="flex items-center justify-between">
        <PopoverTitle>{t("title")}</PopoverTitle>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={groups === "loading"}
          onClick={refresh}
          aria-label={intl.formatMessage({ id: "common.refresh" })}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </div>
      <p className="text-ui-sm text-muted-foreground">{t("hint")}</p>
      <div className="min-h-0 overflow-y-auto border-y border-border py-1">
        {typeof groups === "string" || !groups.length ? (
          <p role="status" className="py-3 text-center text-ui-sm">
            {t(typeof groups === "string" ? groups : "empty")}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.name} className="py-1">
              <h3 className="px-2 text-ui-sm font-medium break-all">{group.name}</h3>
              {group.tools.length ? (
                group.tools.map((tool) => (
                  <Button
                    key={tool}
                    type="button"
                    variant="ghost"
                    className="h-auto w-full justify-start gap-2 px-2 py-1.5 text-left text-ui-sm whitespace-normal"
                    onClick={() =>
                      insert(
                        intl.formatMessage(
                          { id: "chat.mcp.request" },
                          { server: group.name, tool },
                        ),
                      )
                    }
                  >
                    <Wrench className="size-3 shrink-0 text-muted-foreground" />
                    <span className="break-all">{tool}</span>
                  </Button>
                ))
              ) : (
                <p className="px-2 text-ui-sm text-muted-foreground">
                  {t(group.connected ? "noTools" : "offline")}
                </p>
              )}
            </section>
          ))
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        className="justify-start"
        onClick={() => {
          close();
          setPendingSettingsSectionIntent("mcp");
          settings();
        }}
      >
        <Settings2 className="size-4" />
        {t("settings")}
      </Button>
    </>
  );
}
