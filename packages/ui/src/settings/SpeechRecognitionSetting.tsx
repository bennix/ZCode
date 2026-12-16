import { Button } from "@/components/ui/button.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.js";
import { useSpeechRecognitionSettings } from "@/hooks/useSpeechRecognitionSettings.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { SettingsRow } from "./SettingsPageParts.js";

export function SpeechRecognitionSetting() {
  const { intl } = useZCodeIntl();
  const t = (key: string) => intl.formatMessage({ id: "settings.speech." + key });
  const { engine, choose, state, install, saving, saveError, available, windows } =
    useSpeechRecognitionSettings();
  if (!available) return null;
  const bundled = state === "bundleReady" || state === "bundleDamaged";
  return (
    <SettingsRow
      label={t("title")}
      description={
        <span className="flex flex-col gap-1">
          <span>{t(engine + "Hint")}</span>
          {engine === "funasr" && (
            <span
              role="status"
              className={
                state === "ready" || state === "bundleReady" ? "text-success" : "text-foreground"
              }
            >
              {t(windows && (state === "missing" || state === "python") ? "windows" : state)}
            </span>
          )}
          {saveError && (
            <span role="alert" className="text-destructive">
              {t("saveError")}
            </span>
          )}
        </span>
      }
      control={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <Select value={engine} disabled={saving} onValueChange={(value) => void choose(value)}>
            <SelectTrigger
              size="lg"
              data-testid="speech-engine"
              aria-label={t("title")}
              className="min-w-0 max-w-full justify-between"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["funasr", "zenmux"] as const).map((value) => (
                <SelectItem key={value} value={value} data-testid={"speech-" + value}>
                  {t(value)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {engine === "funasr" && !bundled && state !== "checking" && (
            <Button
              type="button"
              data-testid="speech-install"
              variant={state === "ready" ? "ghost" : "outline"}
              disabled={state === "installing"}
              onClick={() => void install()}
            >
              {t(
                state === "ready"
                  ? "repair"
                  : state === "missing"
                    ? "install"
                    : state === "installing"
                      ? "working"
                      : "retry",
              )}
            </Button>
          )}
        </div>
      }
    />
  );
}
