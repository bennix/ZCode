import type { ReactNode } from "react";
import { AudioLines } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { cn } from "@/components/lib/utils.js";
import type { useLiveGuidance } from "@/hooks/useLiveGuidance.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

export function LiveGuidanceSetup({
  g,
  text,
  modelId,
  control,
  modelPicker,
}: {
  modelPicker: ReactNode;
  g: ReturnType<typeof useLiveGuidance>;
  text: string;
  modelId?: string;
  control: string;
}) {
  const { intl } = useZCodeIntl();
  const t = (name: string) => intl.formatMessage({ id: "chat.live." + name });
  const localAsr = g.localAsr && !g.native;
  const { setup } = g;
  return (
    <>
      {g.canStream && (
        <select
          data-testid="live-mode"
          value={g.mode}
          aria-label={t("mode")}
          className={cn(control, "w-full shrink-0 font-medium")}
          onChange={(e) => g.choose(e.target.value as typeof g.mode)}
        >
          {(["sentence", ...g.channels] as const).map((v) => (
            <option key={v} value={v}>
              {t(v === "sentence" && g.localAsr ? "funasr" : v)}
            </option>
          ))}
        </select>
      )}
      {!g.native && (
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <div
            data-testid="live-provider"
            className="min-w-0 flex-1 truncate font-medium"
            title={modelId}
          >
            {t(localAsr ? "funasr" : "sentence")}
            {modelId && <> · {modelId}</>}
          </div>
          <span className="shrink-0 text-foreground-subtle" data-testid="live-silence">
            {t(localAsr ? "localSilence" : "silence")}
          </span>
        </div>
      )}
      <p className="text-foreground-subtle">
        {t(g.native ? "local" : localAsr ? "funPrivacy" : "privacy")}
      </p>
      {!g.native && (
        <div className="shrink-0 space-y-1.5">
          {modelPicker || (
            <>
              <Button
                type="button"
                data-testid="live-system-start"
                className="w-full"
                disabled={g.loading || (!!setup && !setup.run)}
                onClick={() =>
                  void (setup
                    ? setup.run?.(setup.reason === "session" ? text : undefined)
                    : g.startSystem())
                }
              >
                <AudioLines aria-hidden className="size-4" />
                {t(setup?.label ?? "systemStart")}
              </Button>
              {setup && (
                <p role="status" className="text-foreground-subtle">
                  {t(setup.reason)}
                </p>
              )}
            </>
          )}
        </div>
      )}
      <div className="flex min-w-0 shrink-0 flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="outline"
          data-testid="live-list"
          disabled={g.loading}
          onClick={() => void g.list()}
        >
          {t(g.loading ? "loading" : g.sources.length ? "refresh" : g.native ? "list" : "pick")}
        </Button>
        {g.sources.length > 0 && (
          <select
            data-testid="live-window"
            className="h-7 min-w-0 max-w-full flex-1 basis-40 truncate rounded-md border border-border bg-background px-2 text-ui-sm focus-visible:ring-2 focus-visible:ring-ring"
            value={g.selected}
            aria-label={t("window")}
            onChange={(e) => g.setSelected(e.target.value)}
          >
            <option value="">{t("window")}</option>
            {g.sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {g.selected && (
          <Button type="button" data-testid="live-preview" onClick={() => void g.start()}>
            {t("start")}
          </Button>
        )}
      </div>
    </>
  );
}
