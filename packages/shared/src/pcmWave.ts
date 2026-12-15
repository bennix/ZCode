// 控制附件体积，听写和 Astra 音轨共用一种可验证的单声道 PCM 格式。
export const WAVE_RATE = 16000;
export function encodeWave(samples: Float32Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const write = (offset: number, text: string) =>
    new Uint8Array(buffer, offset, text.length).set(new TextEncoder().encode(text));
  write(0, "RIFF");
  view.setUint32(4, buffer.byteLength - 8, true);
  write(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, WAVE_RATE, true);
  view.setUint32(28, WAVE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, buffer.byteLength - 44, true);
  samples.forEach((value, i) =>
    view.setInt16(44 + i * 2, Math.round(Math.min(1, Math.max(-1, value)) * 32767), true),
  );
  return buffer;
}

export function isComposerWave(data: string, maxSeconds = 180): boolean {
  if (
    typeof data !== "string" ||
    data.length < 64 ||
    data.length > Math.ceil((44 + maxSeconds * WAVE_RATE * 2) / 3) * 4 ||
    data.length % 4 !== 0 ||
    /[^A-Za-z0-9+/=]/u.test(data)
  )
    return false;
  try {
    const head = atob(data.slice(0, 60));
    const size = (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
    const view = new DataView(Uint8Array.from(head, (ch) => ch.charCodeAt(0)).buffer);
    return (
      size > 44 &&
      size % 2 === 0 &&
      head.startsWith("RIFF") &&
      head.slice(8, 16) === "WAVEfmt " &&
      head.slice(36, 40) === "data" &&
      view.getUint32(4, true) === size - 8 &&
      view.getUint32(16, true) === 16 &&
      view.getUint16(20, true) === 1 &&
      view.getUint16(22, true) === 1 &&
      view.getUint32(24, true) === WAVE_RATE &&
      view.getUint16(34, true) === 16 &&
      view.getUint32(40, true) === size - 44 &&
      data.slice(0, -2).indexOf("=") < 0
    );
  } catch {
    return false;
  }
}
