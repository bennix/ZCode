import type { IPlatformService } from "@zcode/shared";

export type SpeechRecognitionEngine = "funasr" | "zenmux";
export type FunAsrStream = Awaited<ReturnType<typeof openFunAsr>>;
const samplesPerBlock = 9600;

// 单个录音只用一条串行推理流。中间结果不进入草稿和命令，final 之后的下一句使用新缓存。
export async function openFunAsr(
  invoke: IPlatformService["funAsr"],
  signal: AbortSignal,
  preview: (text: string) => void,
  onFailure: () => void,
) {
  if (!invoke) throw Error("missing");
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    signal.removeEventListener("abort", close);
    void invoke({ op: "stop", id }).catch(() => {});
  };
  signal.addEventListener("abort", close, { once: true });
  try {
    const result = await invoke({ op: "start", id });
    signal.throwIfAborted();
    if (result.state !== "ready") throw Error(result.state);
  } catch (err) {
    close();
    throw err;
  }
  let tail = new Int16Array(samplesPerBlock);
  let used = 0,
    pending = 0;
  let queue = Promise.resolve();
  const fail = () => {
    if (closed) return;
    close();
    onFailure();
  };
  const send = (pcm: Int16Array, final: boolean) => {
    if (++pending > 8) fail();
    const result = queue
      .then(async () => {
        if (closed) return "";
        const reply = await invoke({ op: "chunk", id, pcm, final });
        if (closed) return "";
        if (reply.state !== "ready" || typeof reply.text !== "string") throw Error("failed");
        preview(final ? "" : reply.text);
        return reply.text.trim();
      })
      .catch(() => {
        fail();
        return "";
      });
    queue = result.then(() => {
      pending--;
    });
    return result;
  };
  return {
    push(samples: Float32Array) {
      if (closed) return;
      for (const sample of samples) {
        const value = Math.max(-1, Math.min(1, sample));
        tail[used++] = Math.round(value * (value < 0 ? 32768 : 32767));
        if (used === samplesPerBlock) {
          void send(tail, false);
          tail = new Int16Array(samplesPerBlock);
          used = 0;
        }
      }
    },
    final() {
      const result = send(tail.slice(0, used), true);
      tail = new Int16Array(samplesPerBlock);
      used = 0;
      return result;
    },
  };
}
export function funAsrError(error: unknown) {
  if (error instanceof Error && error.message === "bundleDamaged") return "bundleDamaged";
  return error instanceof Error && (error.message === "missing" || error.message === "installing")
    ? "localMissing"
    : error instanceof Error && error.message === "busy"
      ? "localBusy"
      : "localError";
}
