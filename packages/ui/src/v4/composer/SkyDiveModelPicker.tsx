import { Button } from "@/components/ui/button.js";
import type { ModelSelectionState } from "@/hooks/useModelSelectionView.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

export interface SkyDiveModels {
  state: ModelSelectionState;
  choose: (providerId: string, modelId: string) => void;
  reload?: () => void;
  openSettings?: () => void;
}

// 在配置密钥之前初始化的草稿会保留空选择。小窗是模态框，不能要求用户操作背后的模型菜单。
// 使用当前 Composer 的候选和选模回调，等它提供完整提交配置后再显示执行入口。
export function SkyDiveModelPicker({
  models,
  control,
}: {
  models: SkyDiveModels;
  control: string;
}) {
  const { intl } = useZCodeIntl();
  const t = (id: string) => intl.formatMessage({ id });
  const { state, choose, reload, openSettings } = models;
  if (state.status === "loading") return <p role="status">{t("chat.live.loading")}</p>;
  if (state.status === "unavailable")
    return (
      <p role="status">
        {t(
          state.reason === "remote-waiting"
            ? "chat.toolbar.model.remoteWaiting"
            : "chat.toolbar.model.targetMissing",
        )}
      </p>
    );
  if (state.status === "error")
    return (
      <Button
        type="button"
        data-testid="sky-reload"
        className="w-full"
        disabled={!reload}
        onClick={reload}
      >
        {t("chat.toolbar.model.loadFailedRetry")}
      </Button>
    );
  const options = state.view.providers.flatMap((p) =>
    p.config.visibility === "hidden"
      ? []
      : p.models
          .filter((m) => m.config.optionSpecs.reasoningLevel.values.length > 0)
          .map((m) => ({
            providerId: p.providerId,
            modelId: m.modelId,
            label: (p.providerName || p.providerId) + " · " + m.modelId,
            value: JSON.stringify([p.providerId, m.modelId]),
          })),
  );
  if (!options.length)
    return (
      <>
        <p role="status" className="text-foreground-subtle">
          {t("chat.sky.noModels")}
        </p>
        {openSettings && (
          <Button
            type="button"
            data-testid="sky-settings"
            className="w-full"
            onClick={openSettings}
          >
            {t("chat.error.modelSettings")}
          </Button>
        )}
      </>
    );
  return (
    <select
      data-testid="sky-model"
      value=""
      aria-label={t("chat.toolbar.model.label")}
      className={control + " w-full shrink-0 truncate font-medium"}
      onChange={(event) => {
        const next = options.find((item) => item.value === event.target.value);
        if (next) choose(next.providerId, next.modelId);
      }}
    >
      <option disabled value="">
        {t("chat.sky.chooseModel")}
      </option>
      {options.map((item) => (
        <option key={item.value} value={item.value}>
          {item.label}
        </option>
      ))}
    </select>
  );
}
