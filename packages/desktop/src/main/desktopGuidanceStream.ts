import { WebSocket, type ClientOptions } from "ws";
import type { GuidanceStreamRequest, GuidanceStreamEvent } from "@zcode/shared";

const maxPacket = 2 * 1024 * 1024;
export function openGuidanceSocket(
  { id, provider, key, model }: GuidanceStreamRequest,
  dispatch: (event: GuidanceStreamEvent) => void,
  connect: (url: string, options: ClientOptions) => WebSocket = (url, options) =>
    new WebSocket(url, options),
) {
  if (
    (provider !== "openai" && provider !== "gemini") ||
    typeof key !== "string" ||
    !/^[!-~]{1,1024}$/u.test(key) ||
    key.startsWith("sk-subs-") ||
    typeof model !== "string" ||
    !/^[a-zA-Z0-9._-]{1,120}$/u.test(model)
  )
    return null;
  const google = provider === "gemini";
  const url = google
    ? "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
    : "wss://api.openai.com/v1/realtime?model=" + encodeURIComponent(model);
  let socket: WebSocket;
  try {
    socket = connect(url, {
      headers: google ? { "x-goog-api-key": key } : { Authorization: "Bearer " + key },
      handshakeTimeout: 12000,
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: maxPacket,
    });
  } catch {
    return null;
  }
  let closed = false;
  const expire = setTimeout(() => close(true), 300000);
  let alive = true;
  const health = setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN) return;
    if (!alive) return close(true);
    alive = false;
    socket.ping();
  }, 15000);
  function close(notify = false) {
    if (closed) return;
    closed = true;
    clearTimeout(expire);
    clearInterval(health);
    socket.terminate();
    if (notify) dispatch({ id, type: "closed" });
  }
  socket.on("error", () => close(true));
  socket.once("close", () => close(true));
  socket.once("open", () => {
    if (!closed) dispatch({ id, type: "open" });
  });
  socket.on("pong", () => {
    alive = true;
  });
  socket.on("message", (data) => {
    if (closed) return;
    // Gemini 也会用二进制帧承载 JSON，不能按二进制音频直接播放。
    const raw = Array.isArray(data)
      ? Buffer.concat(data)
      : Buffer.isBuffer(data)
        ? data
        : Buffer.from(data);
    dispatch({ id, type: "message", data: raw.toString("utf8") });
  });
  return {
    close: () => close(),
    send(data: string) {
      if (closed) return;
      if (
        typeof data !== "string" ||
        socket.readyState !== WebSocket.OPEN ||
        Buffer.byteLength(data) > maxPacket ||
        socket.bufferedAmount > maxPacket
      )
        return close(true);
      socket.send(data, (err) => {
        if (err) close(true);
      });
    },
  };
}
