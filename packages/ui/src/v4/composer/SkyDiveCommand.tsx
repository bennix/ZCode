import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type Dispatch,
  type SetStateAction,
} from "react";
import { ArrowLeft, CheckCheck, Mic, Monitor, Square, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useDictation } from "@/hooks/useDictation.js";
import type { useLiveGuidance } from "@/hooks/useLiveGuidance.js";
import { previewSkyDive, type SkyDivePreview } from "@/lib/skyDive.js";

export function SkyDiveCommand({
  g,
  text,
  setText,
  children,
  modelPicker,
  insert,
}: {
  g: ReturnType<typeof useLiveGuidance>;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  children: ReactNode;
  modelPicker: ReactNode;
  insert: (text: string) => void;
}) {
  const { intl, locale } = useZCodeIntl();
  const t = (id: string) => intl.formatMessage({ id: "chat.sky." + id });
  const [review, setReview] = useState<SkyDivePreview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const voice = useDictation(
    g.scope,
    !g.native && !review && !g.loading,
    (value) => setText((previous) => (previous ? previous + " " + value : value)),
    g.localAsr ? "funasr" : "zenmux",
  );
  const recording = voice.state === "recording";
  const busy = voice.state !== "idle";
  const micLabel = intl.formatMessage({
    id: recording ? "chat.voice.stop" : voice.local ? "chat.voice.localStart" : "chat.voice.start",
  });
  // 预演只对当时的接收目标有效，不能把空闲时的确认转成另一回合的引导。
  useLayoutEffect(() => {
    setReview(null);
    setConfirmed(false);
  }, [g.route, g.setup?.reason, g.mode]);
  useLayoutEffect(() => {
    if (review) edit.current?.focus();
    else if (!busy && !g.native) input.current?.focus();
  }, [review, busy, g.native]);
  function preview() {
    if (!busy && text.trim() && !g.loading) {
      setConfirmed(false);
      setReview(previewSkyDive(text, locale));
    }
  }
  if (g.native) return children;
  if (!review)
    return (
      <>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-1">
          <span className="font-medium">{t("single")}</span>
          <span className="text-ui-caption text-foreground-subtle">
            {t(voice.local ? "micLocal" : "micCloud")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1 rounded-lg border border-border bg-background p-1 focus-within:border-ring">
          <textarea
            data-testid="sky-input"
            data-sky-focus=""
            className="min-w-0 flex-1 resize-none rounded-md bg-transparent px-1.5 py-1 text-ui-base outline-none placeholder:text-foreground-subtle"
            rows={text.length > 38 || text.includes("\n") ? 2 : 1}
            aria-label={t("placeholder")}
            placeholder={t("placeholder")}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.stopPropagation();
              if (!event.nativeEvent.isComposing && !event.shiftKey) {
                event.preventDefault();
                if (!event.repeat) preview();
              }
            }}
          />
          <Button
            type="button"
            variant={recording ? "destructive" : "ghost"}
            size="icon"
            title={micLabel}
            aria-label={micLabel}
            data-testid="sky-mic"
            disabled={g.loading || (busy && !recording)}
            onClick={() => (recording ? voice.stop() : void voice.start())}
          >
            {recording ? <Square aria-hidden className="fill-current" /> : <Mic aria-hidden />}
          </Button>
          {busy ? (
            <Button type="button" variant="ghost" onClick={voice.cancel}>
              {t("cancel")}
            </Button>
          ) : (
            <Button
              type="button"
              data-testid="sky-preview"
              disabled={g.loading || !text.trim()}
              onClick={preview}
            >
              {t("preview")}
            </Button>
          )}
        </div>
        {(voice.error || busy) && (
          <p role="status" className="break-words text-foreground-subtle">
            {intl.formatMessage(
              {
                id:
                  "chat.voice." +
                  (voice.error ??
                    (voice.local && voice.state === "asking"
                      ? "localAsking"
                      : voice.local && voice.state === "transcribing"
                        ? "localFinal"
                        : voice.state)),
              },
              { seconds: voice.seconds },
            )}
            {voice.partial && <> · {voice.partial}</>}
          </p>
        )}
        {!busy && (
          <>
            <div className="flex shrink-0 items-center gap-2 text-ui-caption text-foreground-subtle">
              {t("continuous")}
              <span className="h-px flex-1 bg-border" />
            </div>
            {children}
          </>
        )}
      </>
    );
  const local = review.answer !== undefined || !!review.invalid;
  const guide = g.guiding;
  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2">
        <Button
          type="button"
          ref={edit}
          variant="ghost"
          size="sm"
          data-testid="sky-edit"
          data-sky-focus=""
          onClick={() => setReview(null)}
        >
          <ArrowLeft aria-hidden />
          {t("edit")}
        </Button>
        <span role="status" className="flex items-center gap-1 text-foreground-subtle">
          <Monitor aria-hidden className="size-3.5" />
          {t(local ? "local" : "review")}
        </span>
      </div>
      {local ? (
        <>
          <div className="shrink-0 rounded-lg bg-background p-3">
            <p className="max-h-16 overflow-auto break-words text-foreground-subtle">{text}</p>
            {review.invalid ? (
              <p className="mt-2">{t(review.invalid)}</p>
            ) : (
              <p
                data-testid="sky-answer"
                className="mt-2 break-words text-ui-lg font-semibold tabular-nums"
              >
                {review.answer}
              </p>
            )}
          </div>
          {review.answer && (
            <Button
              type="button"
              variant="outline"
              data-testid="sky-insert"
              onClick={() => insert(review.answer!)}
            >
              {intl.formatMessage({ id: "chat.live.insert" })}
            </Button>
          )}
        </>
      ) : (
        <>
          <ol className="max-h-36 shrink-0 list-decimal space-y-1.5 overflow-auto rounded-lg bg-background py-2 pl-8 pr-2 text-ui-base">
            {review.steps.map((step, index) => (
              <li key={index} className="whitespace-pre-wrap break-words">
                {step}
              </li>
            ))}
          </ol>
          {!modelPicker && (
            <p className="text-foreground-subtle">
              {g.setup
                ? intl.formatMessage({ id: "chat.live." + g.setup.reason })
                : t(guide ? "guideHint" : "executeHint")}
            </p>
          )}
          {!g.setup && review.sensitive && (
            <label className="flex items-start gap-2 font-medium">
              <input
                type="checkbox"
                className="mt-0.5"
                data-testid="sky-confirm"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
              />
              <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden />
              {t("risk")}
            </label>
          )}
          {modelPicker ||
            (g.setup?.label && g.setup.run ? (
              <Button
                type="button"
                data-testid="sky-setup"
                onClick={() => void g.setup?.run?.(g.setup.reason === "session" ? text : undefined)}
              >
                {intl.formatMessage({ id: "chat.live." + g.setup.label })}
              </Button>
            ) : (
              <Button
                type="button"
                data-testid="sky-execute"
                disabled={!g.route || !!g.setup || (review.sensitive && !confirmed)}
                onClick={() => {
                  if (g.route) g.startText(text, g.route);
                }}
              >
                <CheckCheck aria-hidden />
                {t(guide ? "guide" : "execute")}
              </Button>
            ))}
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setText("");
              setReview(null);
            }}
          >
            {t("cancel")}
          </Button>
        </>
      )}
    </>
  );
}
