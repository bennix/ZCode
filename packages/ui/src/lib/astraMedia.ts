import { encodeWave, WAVE_RATE } from "@zcode/shared";

export function mediaKind(file: File) {
  if (file.type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv)$/iu.test(file.name))
    return "video";
  if (file.type.startsWith("audio/") || /\.(wav|mp3|ogg|m4a|flac|aac|opus)$/iu.test(file.name))
    return "audio";
  return null;
}
export async function decodeWave(blob: Blob) {
  const decoder = new OfflineAudioContext(1, 1, WAVE_RATE);
  const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
  if (buffer.duration > 181) throw new RangeError();
  const mono = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < channel.length; i++)
      mono[i] = (mono[i] ?? 0) + (channel[i] ?? 0) / buffer.numberOfChannels;
  }
  return encodeWave(mono);
}

async function waitFor(media: HTMLMediaElement, event: string, signal: AbortSignal) {
  await new Promise<void>((resolve, reject) => {
    const cleanup = new AbortController();
    const options = { once: true, signal: cleanup.signal };
    const done = (error?: unknown) => {
      cleanup.abort();
      if (error) reject(error);
      else resolve();
    };
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    deadline.throwIfAborted();
    deadline.addEventListener("abort", () => done(deadline.reason), options);
    media.addEventListener(event, () => done(), options);
    media.addEventListener("error", () => done(Error("media")), options);
  });
}

// Astra 不接受视频文件。按时间顺序合成一张带时间戳的画面表，避免触发多图分批重传。
async function sampleVideo(
  video: HTMLVideoElement,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const count = Math.min(9, Math.max(1, Math.ceil(video.duration / 3)));
  const cols = Math.min(3, count);
  const canvas = document.createElement("canvas");
  const width = 480,
    height = 300;
  canvas.width = width * cols;
  canvas.height = height * Math.ceil(count / cols);
  const ctx = canvas.getContext("2d");
  if (!ctx || !video.videoWidth || !video.videoHeight) throw Error("video");
  ctx.fillStyle = "#0d1424";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const scale = Math.min(width / video.videoWidth, (height - 30) / video.videoHeight);
  const w = video.videoWidth * scale,
    h = video.videoHeight * scale;
  for (let i = 0; i < count; i++) {
    const ready = waitFor(video, "seeked", signal);
    video.currentTime = ((i + 0.5) * video.duration) / count;
    await ready;
    const x = (i % cols) * width,
      y = Math.floor(i / cols) * height;
    ctx.drawImage(video, x + (width - w) / 2, y + (height - 30 - h) / 2, w, h);
    ctx.fillStyle = "white";
    ctx.font = "16px monospace";
    ctx.fillText(
      video.currentTime.toFixed(2) + "s / " + video.duration.toFixed(2) + "s",
      x + 10,
      y + height - 9,
    );
    progress((i + 1) / (count + 1));
  }
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error("frame"))), "image/jpeg", 0.89),
  );
}

export async function prepareAstraMedia(
  file: File,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const kind = mediaKind(file);
  if (!kind) return { files: [file], silent: false };
  if (file.size > 64 * 1024 * 1024) throw new RangeError();
  const media = document.createElement(kind);
  const url = URL.createObjectURL(file);
  const files: File[] = [];
  try {
    media.muted = true;
    media.preload = "auto";
    const ready = waitFor(media, "loadeddata", signal);
    media.src = url;
    await ready;
    if (!Number.isFinite(media.duration) || media.duration > 180) throw new RangeError();
    if (media instanceof HTMLVideoElement) {
      files.push(
        new File([await sampleVideo(media, signal, progress)], file.name + ".frames.jpg", {
          type: "image/jpeg",
        }),
      );
    }
    signal.throwIfAborted();
    const wav = await decodeWave(file).catch((error: unknown) => {
      if (files.length === 0) throw error;
      return null;
    });
    signal.throwIfAborted();
    if (wav)
      files.push(
        new File([wav], file.name.replace(/\.wav$/iu, "") + ".wav", { type: "audio/wav" }),
      );
    return { files, silent: !wav };
  } finally {
    media.removeAttribute("src");
    media.load();
    URL.revokeObjectURL(url);
  }
}
