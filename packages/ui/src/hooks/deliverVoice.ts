import { ZCODE_CUA_OFFICIAL_PLUGIN_ID } from "@zcode/shared";
import type { IPlatformService } from "@zcode/shared";
import type { AttachmentRef } from "@zcode/shared/zcode-protocol-v4";
import type { useOptionalServices } from "./useServices.js";
import type { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { LiveContext } from "./useLiveGuidance.js";
import {
  isVoiceFiller,
  englishAction,
  needsEnglishAction,
  translationPrompt,
} from "../lib/skyfallEnglish.js";
import { sampleWindow, speechWave } from "@/lib/liveCapture.js";
import type { GuidanceGate, SpeechGate } from "@/lib/liveGuidance.js";
export type Source = { id: string; name: string };
export type Run = {
  id: string;
  stream?: (block: Float32Array) => void;
  abort: AbortController;
  armed: boolean;
  single?: boolean;
  spoken?: string;
  reading?: boolean;
  waiting?: { audio: Float32Array | Promise<string>; route: string | null };
  busy: boolean;
  stopStarted?: () => void;
  allowFrame: boolean;
  lastGrid: Uint8Array | null;
  phrases: SpeechGate;
  commands: GuidanceGate;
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
  | "reserving"
  | "tracking"
  | "dispatching"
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
    translate?: NonNullable<ReturnType<typeof useOptionalServices>>["zcodeAgentService"];
    prepareAccess?: IPlatformService["prepareGuidanceAccess"];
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
  // 上一轮可能在五秒断句或异步投递期间结束。失效的是这一句的目标，
  // 不能把它改发给别的执行，也不能让整个持续监听随之退出。
  const skipPhrase = (uncertain = false) => {
    if (signal.aborted) return;
    if (run.single) finish(uncertain ? "chat.live.failed" : "chat.live.changed");
    else setMessage(uncertain ? "chat.live.unconfirmed" : "chat.live.continuing");
  };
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
      setMessage("chat.voice." + result.error);
      return;
    }
    const text = result.text.trim();
    if (!run.single && isVoiceFiller(text)) return;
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
      skipPhrase();
      return;
    }
    // 电脑权限只在真实指令交给工具前检查。等待系统设置期间可能已急停或切换会话，
    // 因此不能直接续发，缺少授权时也不能留下监听器或上传窗口画面。
    if (state.prepareAccess) {
      const missing = await state.prepareAccess("control", run.id).catch(() => "unavailable");
      if (signal.aborted) return;
      if (missing) {
        if (run.single) setWords("");
        finish("chat.live.access." + missing);
        return;
      }
      if (!ready()) {
        skipPhrase();
        return;
      }
    }
    const guide = p.snapshot?.inputRouting.mode !== "startNow";
    const execution = p.snapshot?.control.activeWorks.find(
      (w) => w.kind === "primaryTurn",
    )?.foregroundExecutionId;
    if (guide && !execution) {
      skipPhrase();
      return;
    }
    let action = "";
    if (state.translate && needsEnglishAction(text)) {
      setMessage("chat.live.translating");
      try {
        const result = await state.translate.generateWorkspaceText({
          workspacePath: p.workspacePath,
          workspaceIdentity: p.workspaceIdentity,
          selection: p.submission.modelSelection,
          querySource: "skyfall-english",
          prompt: translationPrompt(text),
          maxOutputTokens: 2048,
        });
        if (signal.aborted) return;
        if (result.toolCalls?.length || result.finishReason === "length")
          throw Error("Incomplete translation");
        const translated = englishAction(text, result.text);
        if (translated === null) {
          if (run.single) finish("chat.live.unclearAction");
          else setMessage("chat.live.unclearAction");
          return;
        }
        action = translated;
      } catch {
        if (signal.aborted) return;
        if (run.single) finish("chat.live.translationFailed");
        else setMessage("chat.live.translationFailed");
        return;
      }
      // 转换期间可能切换了前台执行，不能把旧译文投递给新任务。
      if (!ready()) {
        skipPhrase();
        return;
      }
      setMessage("");
    }
    const frame =
      source && !guide && run.allowFrame && video.current
        ? sampleWindow(video.current, run.lastGrid)
        : null;
    let attachment: AttachmentRef | undefined;
    setStage(run.single ? "dispatching" : "sending");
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
      skipPhrase();
      return;
    }
    // 标题来自第三方窗口，只以数据呈现；不能让转写文本成为 slash 命令或额外插件引用。
    const plain = (value: string) =>
      value.replace(/[\r\n\u2028\u2029]+/gu, " ").replace(/\]\(/gu, "] (");
    // 实时回调在连接时创建，语言切换后必须按投递当下的词典生成提示及插件显示名。
    const { intl } = current.current;
    const label = intl.formatMessage({ id: "chat.toolbar.control.computer" });
    const originalPrompt = source
      ? intl.formatMessage(
          { id: "chat.live.prompt" },
          { target: JSON.stringify(plain(source.name)), words: plain(text) },
        )
      : intl.formatMessage(
          { id: run.single ? "chat.sky.prompt" : "chat.live.systemPrompt" },
          { words: plain(text) },
        );
    const prompt = action
      ? originalPrompt +
        " " +
        intl.formatMessage({ id: "chat.live.englishAction" }, { action: JSON.stringify(action) })
      : originalPrompt;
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
      skipPhrase();
      return;
    }
    if (guide && !run.stream)
      state.setCommand(guidedTurn?.kind === "turnHeader" ? (guidedTurn.sourceCommandId ?? "") : "");
    if (frame) run.lastGrid = frame.grid;
    setMessage(
      guide
        ? "chat.live.guided"
        : run.single
          ? "chat.sky.sent"
          : attachment
            ? "chat.live.framed"
            : "chat.live.sent",
    );
    return true;
  } catch {
    skipPhrase(true);
  } finally {
    if (!signal.aborted) {
      run.busy = false;
      if (run.single) setStage("tracking");
      else setStage(run.stream ? "connected" : run.phrases.speaking ? "speaking" : "listening");
    }
  }
}
