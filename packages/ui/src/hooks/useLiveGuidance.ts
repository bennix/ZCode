import { useLayoutEffect, useRef, useState } from "react";
import { isRemoteWorkspaceIdentity, ZCODE_CUA_OFFICIAL_PLUGIN_ID } from "@zcode/shared";
import { supportsLiveSubmission, type ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";
import { liveSpeechInput, type VoiceMeter } from "./liveSpeechInput.js";
import { useLiveReply } from "./useLiveReply.js";
import { useProviderSettingsView } from "@/hooks/useProviderSettingsView.js";
import { liveChannels } from "@/lib/liveChannels.js";
import { useOptionalPlatform } from "@/hooks/usePlatform.js";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { usePluginManagementStore } from "@/store/pluginManagementStore.js";
import { bindLiveStop, captureWindowAndVoice } from "@/lib/liveCapture.js";
import { startLiveStream } from "@/lib/liveStream.js";
import { deliverVoice, type Run, type Stage, type Source } from "./deliverVoice.js";
import { GuidanceGate, SpeechGate, liveRoute } from "@/lib/liveGuidance.js";
import type {
  ConversationComposerSendOptions,
  ConversationComposerSendResult,
} from "@/v4/ConversationComposer.js";
import type { ComposerSubmissionConfig } from "@/v4/composer/composerSubmissionConfig.js";
import type { AttachmentPutFn } from "@/v4/composer/attachmentUpload.js";

export interface LiveContext {
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  sessionId: string | null;
  onCreateTask?: () => void;
  snapshot: ConversationSnapshot | null;
  submission: ComposerSubmissionConfig | null;
  canSubmit: boolean;
  onStop: () => void;
  onSendText: (
    text: string,
    options: ConversationComposerSendOptions,
  ) => Promise<ConversationComposerSendResult | void>;
  attachmentPut: AttachmentPutFn;
}

export function useLiveAvailable(identity?: string, remote?: string) {
  const platform = useOptionalPlatform();
  return Boolean(
    platform?.isDesktopRuntime &&
    platform.listGuidanceWindows &&
    !remote &&
    !isRemoteWorkspaceIdentity(identity?.trim() || ""),
  );
}

export function useLiveGuidance(props: LiveContext) {
  const platform = useOptionalPlatform();
  const services = useOptionalServices();
  const service = services?.providerSettingsService;
  const { intl, locale } = useZCodeIntl();
  const { state } = useProviderSettingsView();
  const channels = liveChannels(
    state.status === "ready" ? state.view.providers : [],
    props.submission?.modelSelection.providerId,
  );
  const available = useLiveAvailable(props.workspaceIdentity, props.remoteSessionId);
  const workspaceKey = props.workspaceIdentity?.trim() || props.workspacePath;
  const pluginState = usePluginManagementStore((s) =>
    (s.workspaceIdentity?.trim() || s.workspacePath) === workspaceKey &&
    !s.loading &&
    !s.togglingPluginId
      ? s.plugins.find((p) => p.id === ZCODE_CUA_OFFICIAL_PLUGIN_ID)?.enabled
      : undefined,
  );
  const plugin = pluginState === true;
  const enablePlugin =
    pluginState === false && services?.pluginManagementService
      ? async () => {
          if (
            !(await usePluginManagementStore
              .getState()
              .setEnabled(ZCODE_CUA_OFFICIAL_PLUGIN_ID, true, services.pluginManagementService))
          )
            setMessage("chat.live.pluginError");
        }
      : undefined;
  const route = liveRoute(props.snapshot, props.sessionId);
  const allowed =
    available &&
    plugin &&
    props.submission &&
    supportsLiveSubmission(props.submission.mode, props.submission.planEnabled) &&
    props.snapshot?.config?.mode !== "yolo" &&
    props.canSubmit &&
    !!route;
  const current = useRef({ props, allowed, route, intl });
  const video = useRef<HTMLVideoElement>(null);
  const active = useRef<Run | null>(null);
  const [sources, setSources] = useState<Source[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [armed, setArmed] = useState(false);
  const local = useLiveReply(active, props.snapshot, locale, armed);
  const meter = useRef<VoiceMeter["current"]>(null);
  const [system, setSystem] = useState(false);
  const [frames, setFrames] = useState(false);
  const [words, setWords] = useState("");
  const [message, setMessage] = useState("");
  const [shortcut, setShortcut] = useState(false);
  const discovery = useRef(0);
  const [mode, setMode] = useState<"sentence" | "gemini" | "openai">("sentence");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [reply, setReply] = useState("");
  const valid =
    /^[!-~]{1,1024}$/u.test(key.trim()) &&
    !key.trim().startsWith("sk-subs-") &&
    /^[a-zA-Z0-9._-]{1,120}$/u.test(model.trim());
  function choose(next: typeof mode) {
    if (active.current || (next !== "sentence" && !channels.includes(next))) return;
    setMode(next);
    setKey("");
    setModel(next === "gemini" ? "gemini-4-live" : next === "openai" ? "gpt-realtime-2.1" : "");
    setWords("");
    setReply("");
    setMessage("");
  }

  function finish(reason = "", interrupt = false) {
    const run = active.current;
    if (!run) return;
    active.current = null;
    run.abort.abort(interrupt ? "interrupt" : "ended");
    setArmed(false);
    setShortcut(false);
    setStage("idle");
    setMessage(reason);
    setKey("");
    if (interrupt && run.armed) {
      if (current.current.props.snapshot?.control.canStop) current.current.props.onStop();
      else run.stopStarted?.();
    }
  }

  const scope = JSON.stringify([
    workspaceKey,
    props.remoteSessionId,
    props.sessionId,
    props.submission,
    available,
  ]);
  useLayoutEffect(() => {
    return () => {
      discovery.current++;
      const run = active.current;
      active.current = null;
      run?.abort.abort();
    };
  }, [scope]);
  useLayoutEffect(() => {
    setStage("idle");
    setArmed(false);
    setWords("");
    setMessage("");
    setShortcut(false);
    setLoading(false);
    setSelected("");
    setSources([]);
    setFrames(false);
    setKey("");
    setReply("");
  }, [scope]);
  useLayoutEffect(() => {
    current.current = { props, allowed, route, intl };
    if (mode !== "sentence" && !channels.includes(mode)) {
      finish("chat.live.changed");
      choose("sentence");
    }
    if (active.current?.armed && !plugin) finish("chat.live.plugin", true);
    if (active.current?.armed && props.snapshot?.config?.mode === "yolo")
      finish("chat.live.config", true);
  });

  async function list() {
    if (loading || active.current || !available || !platform?.listGuidanceWindows) return;
    const request = ++discovery.current;
    setLoading(true);
    setSources([]);
    setSelected("");
    setMessage("");
    try {
      const windows = await platform.listGuidanceWindows();
      if (discovery.current !== request) return;
      setSources(windows);
      if (!windows.length) setMessage("chat.live.noWindows");
    } catch {
      if (discovery.current === request) setMessage("chat.live.noWindows");
    } finally {
      if (discovery.current === request) setLoading(false);
    }
  }

  const delivery = {
    current,
    video,
    setCommand: local.setCommand,
    service,
    setStage,
    setWords,
    setMessage,
    finish,
  };

  function connect(execute: boolean) {
    const run = active.current;
    const source = sources.find((s) => s.id === selected);
    if (
      !run ||
      !platform ||
      !video.current ||
      !source ||
      !shortcut ||
      mode === "sentence" ||
      run.stream ||
      stage !== "listening" ||
      (execute && !allowed) ||
      !valid
    )
      return;
    run.armed = execute;
    setArmed(execute);
    setStage("connecting");
    setMessage("");
    const request = { id: run.id, provider: mode, model: model.trim(), key: key.trim() };
    setKey("");
    try {
      run.stream = startLiveStream(platform, request, execute, video.current, run.abort.signal, {
        ready: () => setStage("connected"),
        input: setWords,
        output: setReply,
        route: () => (current.current.allowed ? current.current.route : null),
        submit: async (words, route) => {
          run.route = route;
          return !!(await deliverVoice(run, source, words, delivery));
        },
        finish: (reason) => finish(reason, true),
        skipped: () => setMessage("chat.live.skipped"),
      });
    } catch {
      finish("chat.live.disconnected");
    }
  }

  async function start(systemControl = false) {
    const source = systemControl ? null : sources.find((s) => s.id === selected);
    if (
      !available ||
      !platform ||
      source === undefined ||
      active.current ||
      !video.current ||
      loading
    )
      return;
    if (systemControl && (mode !== "sentence" || !allowed)) return;
    setSystem(systemControl);
    if ((!service && mode === "sentence") || !crypto.randomUUID) {
      setMessage("chat.voice.service");
      return;
    }
    const run: Run = {
      id: crypto.randomUUID(),
      abort: new AbortController(),
      armed: false,
      busy: false,
      allowFrame: false,
      lastGrid: null,
      phrases: new SpeechGate(),
      commands: new GuidanceGate(),
      count: 0,
      route: null,
    };
    active.current = run;
    setStage("asking");
    setReply("");
    setMessage("");
    setWords("");
    const { signal } = run.abort;
    try {
      const registered = await bindLiveStop(platform, signal, run.id, {
        armed: () => run.armed,
        stop: () => finish("chat.live.stopped", true),
        warn: () => setMessage("chat.live.again"),
        expire: () => finish("chat.live.limit"),
      });
      if (signal.aborted) return;
      setShortcut(registered);
      if (systemControl) {
        // 先取得独占急停，再打开话筒。申请期间权限或任务发生变化时不能开始自动执行。
        if (!registered) return finish("chat.live.shortcut");
        if (!current.current.allowed || current.current.route !== route)
          return finish("chat.live.changed");
        run.armed = true;
        setArmed(true);
      }
      await captureWindowAndVoice(
        source?.id ?? null,
        video.current,
        signal,
        mode === "sentence"
          ? liveSpeechInput(run, source, delivery, meter)
          : (samples) => run.stream?.(samples),
        () => finish("chat.live.capture", true),
        mode === "openai" ? 24000 : 16000,
      );
      if (!signal.aborted) setStage("listening");
    } catch {
      if (!signal.aborted) finish("chat.live.capture");
    }
  }

  function arm() {
    const run = active.current;
    if (
      mode !== "sentence" ||
      !run ||
      !shortcut ||
      !allowed ||
      stage !== "listening" ||
      run.armed ||
      run.busy ||
      run.phrases.speaking
    )
      return;
    run.phrases = new SpeechGate();
    run.allowFrame = frames;
    run.armed = true;
    setArmed(true);
    setWords("");
    setMessage("");
  }
  const startReason =
    !props.submission ||
    !supportsLiveSubmission(props.submission.mode, props.submission.planEnabled)
      ? "config"
      : !props.sessionId
        ? "session"
        : !plugin
          ? "plugin"
          : !allowed
            ? "config"
            : null;
  const setupAction =
    startReason === "session"
      ? props.onCreateTask
      : startReason === "plugin"
        ? enablePlugin
        : undefined;
  const reason = !shortcut ? "shortcut" : startReason;
  return {
    native: mode !== "sentence",
    canStream: !!platform?.openGuidanceStream && channels.length > 0,
    channels,
    local,
    meter,
    system,
    setupAction,
    startSystem: () => start(true),
    startReason,
    mode,
    choose,
    model,
    setModel,
    key,
    setKey,
    connect,
    reply: mode === "sentence" ? local.text : reply,
    valid,
    shortcut,
    available,
    video,
    sources,
    selected,
    setSelected,
    list,
    loading,
    start: () => start(false),
    stage,
    armed,
    frames,
    setFrames,
    arm,
    reason,
    words,
    message,
    stop: () => finish("chat.live.stopped", true),
  };
}
