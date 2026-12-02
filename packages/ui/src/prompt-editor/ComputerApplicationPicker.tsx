import { useState } from "react";
import type { ComputerApplicationContext } from "@zcode/shared";
import { Monitor } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useComputerApplications } from "@/hooks/useComputerApplications.js";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { Button } from "@/components/ui/button.js";
import { CuaAppSummaryIcon } from "@/ToolCallBlocks/renderers/cuaAppSummaryIcon.js";

export function ComputerApplicationPicker({
  onClose,
  onSelect,
}: {
  onClose: () => void;
  onSelect: (app: ComputerApplicationContext) => void;
}) {
  const { intl } = useZCodeIntl();
  const { apps, loading, error, retry } = useComputerApplications(true);
  const [query, setQuery] = useState("");
  const filtered = apps.filter((app) =>
    `${app.name} ${app.bundleId ?? ""} ${app.executablePath ?? ""}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg" onCloseAutoFocus={(event) => event.preventDefault()}>
        <DialogTitle>{intl.formatMessage({ id: "chat.apps.attach" })}</DialogTitle>
        <DialogDescription>{intl.formatMessage({ id: "chat.apps.description" })}</DialogDescription>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={intl.formatMessage({ id: "chat.apps.search" })}
          placeholder={intl.formatMessage({ id: "chat.apps.search" })}
        />
        <div className="max-h-80 min-h-0 overflow-y-auto" aria-busy={loading}>
          {loading ? (
            <p role="status" className="text-ui-sm text-foreground-subtle">
              {intl.formatMessage({ id: "chat.apps.loading" })}
            </p>
          ) : error ? (
            <div role="alert" className="space-y-2">
              <p>{intl.formatMessage({ id: "chat.apps.error" })}</p>
              <Button variant="outline" onClick={retry}>
                {intl.formatMessage({ id: "chat.apps.retry" })}
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <p role="status" className="text-ui-sm text-foreground-subtle">
              {intl.formatMessage({ id: "chat.apps.empty" })}
            </p>
          ) : (
            <div className="flex flex-col gap-0.5">
              {filtered.map((app) => (
                <button
                  key={`${app.platform}:${app.pid}`}
                  type="button"
                  className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-2 text-left text-ui-base hover:bg-menu-hover focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={intl.formatMessage(
                    { id: "chat.apps.attachName" },
                    { name: app.name },
                  )}
                  onClick={() => onSelect(app)}
                >
                  <CuaAppSummaryIcon
                    bundleId={app.bundleId}
                    name={app.name}
                    fallback={<Monitor className="size-4 shrink-0" />}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{app.name}</span>
                    <span className="block truncate text-ui-xs text-foreground-subtle">
                      {app.bundleId ?? app.executablePath ?? app.platform} · {app.pid}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
