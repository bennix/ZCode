import { useLayoutEffect, useState } from "react";
import { SkyDiveCommand } from "./SkyDiveCommand.js";
import { SkyDiveModelPicker, type SkyDiveModels } from "./SkyDiveModelPicker.js";
import { SkyDiveMark } from "./SkyDiveMark.js";
import { LiveGuidanceSetup } from "./LiveGuidanceSetup.js";
import { LiveVoiceMeter } from "./LiveVoiceMeter.js";
import { LiveTaskActivity } from "./LiveTaskActivity.js";
import { useGuidanceWindow } from "@/hooks/useGuidanceWindow.js";
import { Maximize2, PictureInPicture2, AudioLines, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useLiveGuidance, type LiveContext } from "@/hooks/useLiveGuidance.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { cn } from "@/components/lib/utils.js";

export function LiveGuidance(
  props: LiveContext & {
    models: SkyDiveModels;
    initialText?: string;
    reveal?: number;
    onClose: () => void;
    insert: (value: string) => void;
  },
) {
  const g = useLiveGuidance(props);
  const [text, setText] = useState(props.initialText ?? "");
  useLayoutEffect(() => {
    if (g.stage === "tracking") setText("");
  }, [g.stage]);
  const { intl } = useZCodeIntl();
  const t = (name: string) => intl.formatMessage({ id: "chat.live." + name });

  const localAsr = g.localAsr && !g.native;
  const running = g.stage !== "idle";
  const ready = running && g.stage !== "asking";
  const streaming = g.native && ready && g.stage !== "listening";
  const w = useGuidanceWindow(g.available, running, g.armed || streaming || g.single, props.reveal);
  if (!g.available) return null;
  const compactCall = w.compact && streaming;
  const { setup } = g;
  const read = !g.native && ((!running && !setup) || (ready && !g.armed && !g.single)) && (
    <label className="flex shrink-0 items-center gap-2">
      <input
        type="checkbox"
        data-testid="live-read"
        checked={g.local.read}
        onChange={(e) => g.local.setRead(e.target.checked)}
      />
      {t("read")}
    </label>
  );
  const showActivity =
    ready &&
    g.armed &&
    !g.native &&
    !!g.local.command &&
    props.snapshot?.rows.window.some(
      (r) => r.kind === "turnHeader" && r.sourceCommandId === g.local.command,
    );
  const source = g.sources.find((s) => s.id === g.selected)?.name;
  const control =
    "h-8 min-w-0 rounded-md border border-border bg-background px-2 text-ui-sm focus-visible:ring-2 focus-visible:ring-ring";
  const modelPicker = setup?.reason === "selectModel" && (
    <SkyDiveModelPicker models={props.models} control={control} />
  );
  return (
    <dialog
      ref={w.dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!running) props.onClose();
      }}
      aria-label={t("title")}
      className={cn(
        "m-0 flex min-w-0 flex-col gap-2 bg-surface p-3 text-ui-sm text-foreground",
        compactCall && "gap-1.5 pb-1",
        w.compact
          ? "fixed inset-0 h-dvh max-h-none w-full max-w-none overflow-y-auto border-0 pt-0 backdrop:bg-background"
          : "relative mb-2 w-full rounded-xl border border-border",
      )}
      data-skydive=""
      data-testid="live-panel"
    >
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-1.5 [&_button]:[app-region:no-drag]",
          w.compact &&
            "sticky top-0 z-10 -mx-3 min-h-11 border-b border-border bg-surface px-3 [app-region:no-drag]",
          w.compact && w.mac && "pl-24",
          w.compact && w.windows && "pt-9",
        )}
      >
        <div className="flex items-center gap-1.5 font-medium">
          {running && !g.single ? (
            <AudioLines className="size-4 text-destructive" aria-hidden />
          ) : (
            <SkyDiveMark />
          )}
          {t(
            g.single
              ? "title"
              : g.armed
                ? "active"
                : streaming
                  ? "talk"
                  : running
                    ? "preview"
                    : "title",
          )}
        </div>
        {running && (
          <span role="status" className="min-w-0 flex-1 truncate text-foreground-subtle">
            {t(
              g.system && g.stage === "asking"
                ? "askingMic"
                : g.local.reading
                  ? "reading"
                  : g.native && g.stage === "listening"
                    ? "localOnly"
                    : g.stage,
            )}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          {w.supported && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title={t(w.compact ? "expand" : "compact")}
              aria-label={t(w.compact ? "expand" : "compact")}
              data-testid={w.compact ? "live-expand" : "live-compact"}
              onClick={w.toggle}
            >
              {w.compact ? <Maximize2 aria-hidden /> : <PictureInPicture2 aria-hidden />}
            </Button>
          )}
          {running ? (
            <Button
              type="button"
              size="sm"
              variant="destructive"
              data-testid="live-stop"
              onClick={g.stop}
            >
              <Square className="size-3 fill-current" aria-hidden />
              {t(g.armed ? "halt" : g.single ? "cancel" : streaming ? "endCall" : "end")}
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("close")}
              data-testid="live-close"
              onClick={props.onClose}
            >
              <X aria-hidden />
            </Button>
          )}
        </div>
      </div>
      {!running && (
        <SkyDiveCommand
          modelPicker={modelPicker}
          g={g}
          key={g.scope}
          text={text}
          setText={setText}
          insert={props.insert}
        >
          <LiveGuidanceSetup
            modelPicker={modelPicker}
            text={text}
            g={g}
            control={control}
            modelId={props.submission?.modelSelection.modelId}
          />
          {read}
        </SkyDiveCommand>
      )}
      {ready && !g.native && !g.single && (
        <LiveVoiceMeter
          meter={g.meter}
          localAsr={localAsr}
          reading={g.local.reading}
          armed={g.armed}
        />
      )}
      {ready && (g.system || g.single) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 text-ui-caption text-foreground-subtle">
          <span className="font-medium text-foreground">{t("allApps")}</span>
          <span title={t("keys")}>{t("shortKeys")}</span>
        </div>
      )}
      <div
        className={cn(
          "flex shrink-0 flex-wrap items-center gap-3",
          (!ready || g.system || g.single) && "hidden",
        )}
      >
        <video
          ref={g.video}
          muted
          playsInline
          disablePictureInPicture
          aria-label={t("window")}
          className={cn(
            "aspect-video shrink-0 rounded-lg bg-background object-contain",
            g.armed || streaming ? "w-20" : "w-28",
          )}
        />
        <div className="min-w-0 flex-1 basis-44 space-y-1">
          <div className="truncate font-medium" title={source}>
            {g.native && <>{t(g.mode)} · </>}
            {source}
          </div>
          <p className="text-foreground-subtle">
            {t(
              g.native
                ? streaming
                  ? "sentAudio"
                  : "nativeHint"
                : g.armed
                  ? localAsr
                    ? "localRunning"
                    : "running"
                  : localAsr
                    ? "localPreview"
                    : "previewHint",
            )}
          </p>
          {(g.armed || streaming) && (
            <p className="font-medium" title={t("keys")}>
              {t(w.compact ? "shortKeys" : "keys")}
            </p>
          )}
        </div>
      </div>
      {g.partial && (
        <p
          role="status"
          data-testid="live-partial"
          className="max-h-20 shrink-0 overflow-auto break-words rounded-lg bg-background px-2 py-1.5"
        >
          <span className="mr-2 text-foreground-subtle">{t("partial")}</span>
          {g.partial}
        </p>
      )}
      {ready && g.system && !g.partial && !g.words && !g.message && (
        <p className="rounded-lg bg-background p-3 text-foreground-subtle">
          {t(localAsr ? "localFirst" : "firstCommand")}
        </p>
      )}
      {g.words && (
        <div
          data-testid="live-words"
          className={cn(
            "flex shrink-0 items-center gap-2 rounded-lg bg-background px-2",
            compactCall ? "py-1" : "py-1.5",
          )}
        >
          {g.native && <span className="font-medium text-foreground-subtle">{t("me")}</span>}
          <span className="max-h-16 min-w-0 flex-1 overflow-auto break-words">{g.words}</span>
          {!g.armed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-testid="live-insert"
              onClick={() => props.insert(g.words)}
            >
              {t("insert")}
            </Button>
          )}
        </div>
      )}
      {showActivity && <LiveTaskActivity snapshot={props.snapshot} command={g.local.command} />}
      {g.reply && (
        <div
          data-testid="live-reply"
          className="flex max-h-16 shrink-0 gap-2 overflow-auto break-words rounded-lg bg-background px-2 py-1"
          aria-label={t("reply")}
        >
          <span className="shrink-0 font-medium text-foreground-subtle">{t("reply")}</span>
          <span className="min-w-0">{g.reply}</span>
        </div>
      )}
      {ready && g.native && !streaming && (
        <>
          <div className="grid shrink-0 grid-cols-2 gap-2">
            <label className="flex min-w-0 flex-col gap-1 font-medium">
              {t("model")}
              <input
                className={control}
                aria-label={t("model")}
                value={g.model}
                data-testid="live-model"
                onChange={(e) => g.setModel(e.target.value)}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 font-medium">
              {t("keyLabel")}
              <input
                className={control}
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-label={t("key")}
                placeholder={t("key")}
                value={g.key}
                data-testid="live-key"
                onChange={(e) => g.setKey(e.target.value)}
              />
            </label>
          </div>
          <p className="text-foreground-subtle">{t(g.key && !g.valid ? "invalid" : "keyHint")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              data-testid="live-talk"
              variant="outline"
              disabled={!g.valid || !g.shortcut}
              onClick={() => g.connect(false)}
            >
              {t("talk")}
            </Button>
            <Button
              type="button"
              data-testid="live-arm"
              disabled={!g.valid || !!g.reason}
              onClick={() => g.connect(true)}
            >
              {t("armNative")}
            </Button>
          </div>
          <p className="text-foreground-subtle">
            {t(!g.shortcut ? "shortcut" : (g.reason ?? "nativeConsent"))}
          </p>
        </>
      )}
      {ready && !g.armed && !g.native && !g.single && (
        <>
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2">
            <label className="flex min-w-0 flex-1 basis-44 items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 shrink-0"
                data-testid="live-frames"
                checked={g.frames}
                onChange={(e) => g.setFrames(e.target.checked)}
              />
              {t("frames")}
            </label>
            <Button
              type="button"
              variant="outline"
              data-testid="live-arm"
              disabled={!!g.reason || g.stage !== "listening"}
              onClick={g.arm}
            >
              {t("arm")}
            </Button>
          </div>
          <p className="text-foreground-subtle">{t(g.reason ?? "consent")}</p>
        </>
      )}
      {running && read}
      {g.stage === "tracking" && (
        <Button type="button" variant="outline" data-testid="sky-back" onClick={g.back}>
          {intl.formatMessage({ id: "chat.sky.back" })}
        </Button>
      )}
      {g.local.unavailable && (
        <p role="status" className="text-foreground-subtle">
          {t("noVoice")}
        </p>
      )}
      {g.message &&
        !(
          showActivity &&
          ["chat.live.sent", "chat.sky.sent", "chat.live.guided", "chat.live.framed"].includes(
            g.message,
          )
        ) && (
          <p className="break-words text-foreground-subtle" role="status">
            {intl.formatMessage({ id: g.message })}
          </p>
        )}
    </dialog>
  );
}
