import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useOptionalServices } from "@/hooks/useServices.js";
import { useOptionalPlatform } from "./usePlatform.js";
import { captureWindowAndVoice } from "@/lib/liveCapture.js";
import { openFunAsr, funAsrError, type SpeechRecognitionEngine } from "@/lib/funAsr.js";
import { decodeWave } from "@/lib/astraMedia.js";

type Capture = {
  asr?: AbortController;
  mic?: AbortController;
  flush?: () => void;
  recorder?: MediaRecorder;
  stream?: MediaStream;
  timer?: number;
  clock?: number;
};
function release(c: Capture) {
  c.mic?.abort();
  window.clearTimeout(c.timer);
  window.clearInterval(c.clock);
  if (c.recorder && c.recorder.state !== "inactive") c.recorder.stop();
  c.stream?.getTracks().forEach((track) => track.stop());
}

export function useDictation(
  scope: string,
  enabled: boolean,
  insert: (value: string) => void,
  engine: SpeechRecognitionEngine,
) {
  const platform = useOptionalPlatform();
  const [partial, setPartial] = useState("");
  const providerSettingsService = useOptionalServices()?.providerSettingsService;
  const active = useRef<Capture | null>(null);
  const [state, setState] = useState<"idle" | "asking" | "recording" | "transcribing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const cancel = useCallback(() => {
    const capture = active.current;
    active.current = null;
    capture?.asr?.abort();
    if (capture) release(capture);
    setPartial("");
    setState("idle");
    setError(null);
  }, []);
  useLayoutEffect(() => {
    cancel();
    return cancel;
  }, [scope, enabled, engine, cancel]);

  const start = useCallback(async () => {
    if (!enabled || active.current) return;
    const c: Capture = {};
    active.current = c;
    setState("asking");
    setError(null);
    setSeconds(0);
    const fail = (code: string) => {
      if (active.current === c) {
        cancel();
        setError(code);
      }
    };
    try {
      if (engine === "funasr") {
        const asr = (c.asr = new AbortController());
        const mic = (c.mic = new AbortController());
        const stream = await openFunAsr(platform?.funAsr, asr.signal, setPartial, () =>
          fail("localError"),
        ).catch((err) => {
          fail(funAsrError(err));
          return null;
        });
        if (!stream || active.current !== c) return;
        let audible = false;
        await captureWindowAndVoice(
          null,
          null,
          mic.signal,
          (block) => {
            if (!audible) audible = block.some((v) => Math.abs(v) > 0.012);
            stream.push(block);
          },
          () => fail("invalid"),
        );
        if (active.current !== c) return;
        const flush = () => {
          if (mic.signal.aborted) return;
          release(c);
          setState("transcribing");
          if (!audible) {
            fail("empty");
            return;
          }
          void stream.final().then((text) => {
            if (active.current !== c) return;
            if (!text) {
              fail("empty");
              return;
            }
            insert(text);
            cancel();
          });
        };
        c.flush = flush;
        setState("recording");
        c.clock = window.setInterval(() => setSeconds((s) => s + 1), 1000);
        c.timer = window.setTimeout(flush, 60000);
        return;
      }
      if (!providerSettingsService) {
        fail("service");
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        fail("unavailable");
        return;
      }
      c.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // 授权弹窗返回时用户可能已经切换了会话，此时只释放设备。
      if (active.current !== c) {
        release(c);
        return;
      }
      const recorder = new MediaRecorder(c.stream);
      c.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => fail("invalid");
      recorder.onstop = async () => {
        release(c);
        if (active.current !== c) return;
        setState("transcribing");
        try {
          const wav = await decodeWave(new Blob(chunks, { type: recorder.mimeType })).catch(
            () => null,
          );
          if (!wav) {
            fail("invalid");
            return;
          }
          if (active.current !== c) return;
          // 全静音音轨曾被服务端拒绝并误报网络失败，本地提示重新录音。
          if (!new Uint8Array(wav, 44).some((byte) => byte !== 0)) {
            fail("empty");
            return;
          }
          const bytes = new Uint8Array(wav);
          let str = "";
          for (let i = 0; i < bytes.length; i += 16384)
            str += String.fromCharCode(...bytes.subarray(i, i + 16384));
          const result = await providerSettingsService.transcribeDictation(btoa(str));
          if (active.current !== c) return;
          if ("error" in result) {
            fail(result.error);
            return;
          }
          insert(result.text);
          cancel();
        } catch {
          fail("service");
        }
      };
      recorder.start(1000);
      setState("recording");
      c.clock = window.setInterval(() => setSeconds((s) => s + 1), 1000);
      c.timer = window.setTimeout(() => release(c), 60000);
    } catch (error) {
      // macOS 已拒绝时再次打开麦克风不会弹出原生询问。只处理当前录音的权限错误。
      if (
        active.current === c &&
        error instanceof DOMException &&
        error.name === "NotAllowedError"
      ) {
        const missing = await platform?.prepareGuidanceAccess?.("microphone").catch(() => null);
        if (missing === "microphone") return fail("micSettings");
      }
      fail("permission");
    }
  }, [enabled, engine, platform, providerSettingsService, insert, cancel]);
  const stop = useCallback(() => {
    if (active.current && state === "recording") {
      if (active.current.flush) return active.current.flush();
      setState("transcribing");
      release(active.current);
    }
  }, [state]);
  return { state, error, seconds, start, stop, cancel, partial, local: engine === "funasr" };
}
