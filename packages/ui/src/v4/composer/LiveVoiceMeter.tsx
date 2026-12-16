import { useLayoutEffect, useState } from "react";
import { Mic } from "lucide-react";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { VoiceMeter } from "@/hooks/liveSpeechInput.js";
import { SILENCE_MS } from "@/lib/liveGuidance.js";

const bars = 64;
export function LiveVoiceMeter({
  meter,
  reading,
  armed,
  localAsr,
}: {
  meter: VoiceMeter;
  reading: boolean;
  armed: boolean;
  localAsr?: boolean;
}) {
  const { intl } = useZCodeIntl();
  const [wave, setWave] = useState(() => ({ levels: Array<number>(bars).fill(0), remaining: 0 }));
  useLayoutEffect(() => {
    // 音量更新只重绘这一行，不让整个对话跟着音频块刷新。
    meter.current = (level, quiet) => {
      const remaining = quiet ? Math.max(1, Math.ceil((SILENCE_MS - quiet) / 1000)) : 0;
      const peak = Math.min(1, Math.sqrt(Math.max(0, level - 0.003) * 5));
      setWave((prev) => ({ levels: [...prev.levels.slice(1), peak], remaining }));
    };
    return () => {
      meter.current = null;
    };
  }, [meter]);
  const countdown = !reading && wave.remaining > 0;
  const label = intl.formatMessage({ id: "chat.live.wave" });
  return (
    <div
      className="flex h-12 shrink-0 items-center gap-2 rounded-lg border border-border bg-background px-2"
      data-testid="live-wave"
    >
      <Mic className="size-4 shrink-0 text-foreground-subtle" aria-hidden />
      <div
        role="img"
        aria-label={label}
        className="flex h-8 min-w-0 flex-1 items-center gap-0.5 motion-reduce:hidden"
      >
        {wave.levels.map((level, i) => (
          <span
            key={i}
            className="h-full min-w-0 flex-1 rounded-full bg-success motion-safe:transition-transform motion-safe:duration-75"
            style={{
              transform: "scaleY(" + Math.max(0.075, reading ? 0 : level) + ")",
              opacity: level > 0.08 && !reading ? 1 : 0.38,
            }}
          />
        ))}
      </div>
      <span className="hidden min-w-0 flex-1 text-foreground-subtle motion-reduce:block">
        {label}
      </span>
      {countdown ? (
        <span
          data-testid="live-countdown"
          role="timer"
          className="shrink-0 font-medium tabular-nums"
        >
          {intl.formatMessage(
            {
              id: localAsr
                ? armed
                  ? "chat.live.localCountdown"
                  : "chat.live.localPreviewCountdown"
                : armed
                  ? "chat.live.countdown"
                  : "chat.live.previewCountdown",
            },
            { seconds: wave.remaining },
          )}
        </span>
      ) : null}
    </div>
  );
}
