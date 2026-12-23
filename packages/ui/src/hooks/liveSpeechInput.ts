import type { FunAsrStream } from "@/lib/funAsr.js";
import { deliverVoice, type Run, type Source } from "./deliverVoice.js";

export type VoiceMeter = { current: ((level: number, silenceMs: number) => void) | null };

export function liveSpeechInput(
  run: Run,
  source: Source | null,
  state: Parameters<typeof deliverVoice>[3],
  meter: VoiceMeter,
  stream?: FunAsrStream,
) {
  const { current, setMessage, setStage } = state;
  const { signal } = run.abort;
  let spokenRoute: string | null = null;
  const processPhrase = async (audio: Float32Array | Promise<string>, started: string | null) => {
    if (signal.aborted) return;
    if (run.busy) {
      if (run.waiting) setMessage("chat.live.overlap");
      else {
        run.waiting = { audio, route: started };
        setMessage("chat.live.waiting");
      }
      return;
    }
    run.route = started;
    await deliverVoice(run, source, audio, state);
    const waiting = run.waiting;
    run.waiting = undefined;
    if (!waiting || signal.aborted) return;
    // 等待中的语句仍按原目标校验，先识别急停，再由投递逻辑跳过已失效的指令。
    void processPhrase(waiting.audio, waiting.route);
  };
  return (samples: Float32Array) => {
    if (signal.aborted || run.reading) return;
    const before = run.phrases.speaking;
    const audio = run.phrases.push(samples, stream?.push);
    meter.current?.(run.phrases.level, run.phrases.silenceMs);
    if (!before && run.phrases.speaking) {
      spokenRoute = current.current.route;
      if (!run.busy) setStage("speaking");
    }
    if (audio === "long") {
      // 丢掉本句的识别结果，final 仍要进入原串行流以清空 FunASR 的缓存。
      void stream?.final();
      spokenRoute = null;
      if (!run.busy) setStage("listening");
      setMessage("chat.live.long");
      return;
    }
    if (before && !run.phrases.speaking && !run.busy) setStage("listening");
    if (audio === "final" && stream) void processPhrase(stream.final(), spokenRoute);
    else if (audio instanceof Float32Array) void processPhrase(audio, spokenRoute);
  };
}
