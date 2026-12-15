import { AsyncLocalStorage } from "node:async_hooks";
import type { ClientRequest } from "node:http";

type Progress = (sent: number, total: number) => Promise<void>;
const current = new AsyncLocalStorage<Progress>();
const chunkSize = 64 * 1024;

// provider transport 被多会话复用，进度必须跟随单次物理请求，不能放到共享 fetch 上。
export function withUploadProgress<T>(progress: Progress, run: () => T): T {
  return current.run(progress, run);
}
function reporter(total: number) {
  const report = current.getStore();
  if (!report || total < chunkSize) return;
  let last = -1;
  return async (sent: number) => {
    const pct = Math.floor((sent * 100) / total);
    if (sent !== total && last >= 0 && pct < last + 5) return;
    if (pct <= last) return;
    last = pct;
    // 状态订阅异常不能导致已写出的业务请求被重发。
    await report(sent, total).catch(() => {});
  };
}

export function directWithProgress(send: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (
      !current.getStore() ||
      init?.method?.toUpperCase() !== "POST" ||
      typeof init.body !== "string"
    )
      return send(input, init);
    if (Buffer.byteLength(init.body) < chunkSize) return send(input, init);
    const bytes = Buffer.from(init.body);
    const report = reporter(bytes.length);
    if (!report) return send(input, init);
    const headers = new Headers(init.headers);
    headers.set("content-length", String(bytes.length));
    if (!headers.has("content-type")) headers.set("content-type", "text/plain;charset=UTF-8");
    let offset = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          init.signal?.throwIfAborted();
          await report(offset);
          if (offset === bytes.length) {
            controller.close();
            return;
          }
          const chunk = bytes.subarray(offset, offset + chunkSize);
          controller.enqueue(chunk);
          offset += chunk.length;
        },
      },
      { highWaterMark: 0 },
    );
    const options: RequestInit & { duplex: "half" } = { ...init, headers, body, duplex: "half" };
    return send(input, options);
  };
}

export function sendProxyBody(request: ClientRequest, body: Buffer | undefined) {
  const report = body && reporter(body.length);
  if (!body || !report) {
    request.end(body);
    return;
  }
  if (!request.hasHeader("transfer-encoding"))
    request.setHeader("content-length", String(body.length));
  const write = async (offset: number) => {
    if (request.destroyed || request.writableEnded) return;
    await report(offset);
    if (request.destroyed || request.writableEnded) return;
    if (offset === body.length) {
      request.end();
      return;
    }
    const chunk = body.subarray(offset, offset + chunkSize);
    request.write(chunk, (error) => {
      if (!error) void write(offset + chunk.length);
    });
  };
  if (request.socket) void write(0);
  else request.once("socket", () => void write(0));
}
