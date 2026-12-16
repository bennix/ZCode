import { ZCODE_CUA_OFFICIAL_PLUGIN_ID } from "@zcode/shared";
import type { AttachmentRef } from "@zcode/shared/zcode-protocol-v4";
import type { useOptionalServices } from "./useServices.js";
import type { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { LiveContext } from "./useLiveGuidance.js";
import { sampleWindow, speechWave } from "@/lib/liveCapture.js";
import type { GuidanceGate, SpeechGate } from "@/lib/liveGuidance.js";
export type Source = { id: string; name: string };
export type Run = {
  id: string;
  stream?: (block: Float32Array) => void;
  abort: AbortController;
  armed: boolean;
  spoken?: string;
  reading?: boolean;
  waiting?: { audio: Float32Array | Promise<string>; route: string | null };
  busy: boolean;
  stopStarted?: () => void;
  allowFrame: boolean;
  lastGrid: Uint8Array | null;
  phrases: SpeechGate;
  commands: GuidanceGate;
  count: number;
  route: string | null;
};
export type Stage =
  | "idle"
  | "asking"
  | "connecting"
  | "connected"
  | "listening"
  | "speaking"
  | "transcribing"
  | "sending";

export async function deliverVoice(
  run: Run,
  source: Source | null,
  audio: Float32Array | string | Promise<string>,
  state: {
    current: {
      current: {
        props: LiveContext;
        allowed: boolean | null;
        route: string | null;
        intl: ReturnType<typeof useZCodeIntl>["intl"];
      };
    };
    video: { current: HTMLVideoElement | null };
    service:
      | NonNullable<ReturnType<typeof useOptionalServices>>["providerSettingsService"]
      | undefined;
    setStage: (s: Stage) => void;
    setWords: (s: string) => void;
    setCommand: (id: string) => void;
    setMessage: (s: string) => void;
    finish: (reason: string, interrupt?: boolean) => void;
  },
) {
  const { current, video, service, setStage, setWords, setMessage, finish } = state;
  if (run.busy || run.abort.signal.aborted) return;
  const started = run.route;
  const executing = run.armed;
  const { signal } = run.abort;
  const ready = () =>
    !signal.aborted &&
    run.armed &&
    current.current.allowed &&
    started !== null &&
    current.current.route === started;
  run.busy = true;
  run.count++;
  if (typeof audio !== "string") setStage("transcribing");
  setMessage("");
  try {
    const result =
      typeof audio === "string"
        ? { text: audio }
        : audio instanceof Float32Array
          ? await service?.transcribeDictation(speechWave(audio))
          : { text: await audio };
    if (!result) throw Error("service");
    if (signal.aborted) return;
    if ("error" in result) {
      if (result.error === "empty") setMessage("chat.voice.empty");
      else finish("chat.voice." + result.error);
      return;
    }
    const text = result.text.trim();
    setWords(text);
    if (!text) {
      setMessage("chat.voice.empty");
      return;
    }
    const decision = run.commands.decide(text, executing, performance.now());
    if (decision === "stop") {
      finish("chat.live.stopped", true);
      return;
    }
    if (decision === "preview") return;
    if (decision === "duplicate") {
      setMessage("chat.live.duplicate");
      return;
    }
    const { props: p } = current.current;
    if (!ready() || !started || !p.sessionId || !p.submission) {
      finish("chat.live.changed");
      return;
    }
    const guide = p.snapshot?.inputRouting.mode !== "startNow";
    const execution = p.snapshot?.control.activeWorks.find(
      (w) => w.kind === "primaryTurn",
    )?.foregroundExecutionId;
    if (guide && !execution) {
      finish("chat.live.changed");
      return;
    }
    const frame =
      source && !guide && run.allowFrame && video.current
        ? sampleWindow(video.current, run.lastGrid)
        : null;
    let attachment: AttachmentRef | undefined;
    setStage("sending");
    if (frame) {
      const fileName = "window.jpg",
        mime = "image/jpeg";
      const { ref } = await p.attachmentPut(
        { sessionId: p.sessionId, fileName, mime, dataBase64: frame.data },
        { signal },
      );
      if (signal.aborted) return;
      attachment = {
        ref,
        fileName,
        mime,
        bytes: Math.floor((frame.data.replace(/=+$/u, "").length * 3) / 4),
      };
    }
    if (!ready()) {
      finish("chat.live.changed");
      return;
    }
    // 标题来自第三方窗口，只以数据呈现；不能让转写文本成为 slash 命令或额外插件引用。
    const plain = (value: string) =>
      value.replace(/[\r\n\u2028\u2029]+/gu, " ").replace(/\]\(/gu, "] (");
    // 实时回调在连接时创建，语言切换后必须按投递当下的词典生成提示及插件显示名。
    const { intl } = current.current;
    const label = intl.formatMessage({ id: "chat.toolbar.control.computer" });
    const prompt = source
      ? intl.formatMessage(
          { id: "chat.live.prompt" },
          { target: JSON.stringify(plain(source.name)), words: plain(text) },
        )
      : intl.formatMessage({ id: "chat.live.systemPrompt" }, { words: plain(text) });
    // 引导沿用当前产品轮次。执行 id 和原始命令 id 不同，不能用前者查找回合。
    const guidedTurn = guide
      ? p.snapshot?.rows.window.findLast(
          (row) =>
            row.kind === "turnHeader" &&
            row.state === "running" &&
            row.executionKind !== "controlOnly",
        )
      : undefined;
    if (!guide) run.stopStarted = undefined;
    const sent = await p.onSendText(
      "[@" + label + "](plugin://" + ZCODE_CUA_OFFICIAL_PLUGIN_ID + ") " + prompt,
      {
        submission: p.submission,
        liveGuidance: {
          signal,
          route: started,
          target:
            guide && execution
              ? { kind: "guide", foregroundExecutionId: execution }
              : { kind: "idle" },
          onStarted(stop, commandId) {
            if (signal.reason === "interrupt") stop();
            else if (!signal.aborted) {
              run.stopStarted = stop;
              if (!run.stream) state.setCommand(commandId);
            }
          },
        },
        ...(guide ? { requestedDelivery: "guide" as const } : {}),
        ...(attachment ? { attachments: [attachment] } : {}),
      },
    );
    if (signal.aborted) return;
    if (sent !== "sent") {
      finish("chat.live.changed");
      return;
    }
    if (guide && !run.stream)
      state.setCommand(guidedTurn?.kind === "turnHeader" ? (guidedTurn.sourceCommandId ?? "") : "");
    if (frame) run.lastGrid = frame.grid;
    setMessage(guide ? "chat.live.guided" : attachment ? "chat.live.framed" : "chat.live.sent");
    return true;
  } catch {
    if (!signal.aborted) finish("chat.live.failed");
  } finally {
    if (!signal.aborted) {
      run.busy = false;
      if (run.count >= 20) finish("chat.live.limit");
      else setStage(run.stream ? "connected" : run.phrases.speaking ? "speaking" : "listening");
    }
  }
}
