import { encodeWave, WAVE_RATE, type IPlatformService } from "@zcode/shared";
import { frameChanged } from "./liveGuidance.js";

export function speechWave(samples: Float32Array) {
  const bytes = new Uint8Array(encodeWave(samples));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 16384)
    binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(binary);
}

// Electron 只接受用户选定的窗口源。不要退回 getDisplayMedia 的默认整屏或摄像头。
export async function captureWindowAndVoice(
  id: string | null,
  video: HTMLVideoElement | null,
  signal: AbortSignal,
  onSamples: (samples: Float32Array) => void,
  onEnded: () => void,
  sampleRate: number = WAVE_RATE,
) {
  if (id !== null && !/^window:\d+:\d+$/u.test(id)) throw new Error("window");
  const streams: MediaStream[] = [];
  const context = new AudioContext({ sampleRate });
  const input = context.createScriptProcessor(1024, 1, 1);
  const dispose = () => {
    input.onaudioprocess = null;
    input.disconnect();
    void context.close();
    video?.pause();
    if (video) video.srcObject = null;
    for (const stream of streams)
      for (const track of stream.getTracks()) {
        track.removeEventListener("ended", onEnded);
        track.stop();
      }
  };
  signal.addEventListener("abort", dispose, { once: true });
  const open = async (constraints: MediaStreamConstraints) => {
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    if (signal.aborted) {
      for (const track of stream.getTracks()) track.stop();
      signal.throwIfAborted();
    }
    streams.push(stream);
    for (const track of stream.getTracks())
      track.addEventListener("ended", onEnded, { once: true });
    return stream;
  };
  await context.resume();
  signal.throwIfAborted();
  // 跨应用模式仅录音，界面由现有电脑工具在执行时按需读取。
  if (id !== null) {
    if (!video) throw Error("window");
    const screen = await open({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: id,
          maxFrameRate: 4,
          maxWidth: 1280,
          maxHeight: 1280,
        },
      } as MediaTrackConstraints,
    });
    video.srcObject = screen;
    await video.play();
    signal.throwIfAborted();
  }
  const mic = await open({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    video: false,
  });
  const source = context.createMediaStreamSource(mic);
  // 输出缓冲区保持静音，采集音频绝不回放给扬声器。
  input.onaudioprocess = (event) => {
    if (!signal.aborted) onSamples(event.inputBuffer.getChannelData(0));
  };
  source.connect(input);
  input.connect(context.destination);
}

export function sampleWindow(video: HTMLVideoElement, previous: Uint8Array | null) {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) throw new Error("window");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("canvas");
  canvas.width = 160;
  canvas.height = 100;
  ctx.drawImage(video, 0, 0, 160, 100);
  const pixels = ctx.getImageData(0, 0, 160, 100).data;
  const grid = new Uint8Array(16000);
  for (let i = 0; i < grid.length; i++) {
    const p = i * 4;
    grid[i] = (pixels[p]! * 77 + pixels[p + 1]! * 150 + pixels[p + 2]! * 29) >> 8;
  }
  if (!frameChanged(previous, grid)) return null;
  const ratio = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
  canvas.width = Math.max(1, Math.round(video.videoWidth * ratio));
  canvas.height = Math.max(1, Math.round(video.videoHeight * ratio));
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  const data = canvas.toDataURL("image/jpeg", 0.78).split(",")[1];
  if (!data) throw new Error("frame");
  return { grid, data };
}

export async function bindLiveStop(
  platform: IPlatformService,
  signal: AbortSignal,
  id: string,
  events: { armed: () => boolean; stop: () => void; warn: () => void; expire?: () => void },
) {
  const stop = () => {
    if (!signal.aborted) events.stop();
  };
  let esc = -Infinity;
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    const now = performance.now();
    if (now - esc <= 1000) stop();
    else {
      esc = now;
      events.warn();
    }
  };
  window.addEventListener("keydown", key, { capture: true, signal });
  window.addEventListener("pagehide", stop, { once: true, signal });
  // macOS 把被目标窗口完全遮挡也算 hidden。实际隐藏和锁屏由 Main 的窗口事件通知。
  const hidden = () => {
    if (document.hidden && !events.armed()) stop();
  };
  document.addEventListener("visibilitychange", hidden, { signal });
  // 只有单次指令跟踪有超时，麦克风的生命周期由用户和采集上下文控制。
  const timer = events.expire ? window.setTimeout(events.expire, 300000) : undefined;
  const unsubscribe = platform.onGuidanceStop?.((key) => {
    if (key === id) stop();
  });
  signal.addEventListener(
    "abort",
    () => {
      window.clearTimeout(timer);
      unsubscribe?.();
      platform.releaseGuidanceStop?.(id);
    },
    { once: true },
  );
  return Boolean(unsubscribe && (await platform.claimGuidanceStop?.(id)));
}
