import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join, win32, posix } from "node:path";
import { createInterface } from "node:readline";
import type { FunAsrReply, FunAsrRequest } from "@zcode/shared";

export const funAsrRoot = (resources?: string) =>
  resources
    ? join(resources, "funasr", "online-onnx-v1")
    : join(
        process.env.ZCODE_DESKTOP_HOME_DIR?.trim() || homedir(),
        ".zcode",
        "funasr",
        "online-onnx-v1",
      );
export const localPython = (root: string, platform: NodeJS.Platform = process.platform) =>
  platform === "win32"
    ? win32.join(root, "venv", "Scripts", "python.exe")
    : posix.join(root, "venv", "bin", "python");

export function validFunAsrRequest(value: unknown): value is FunAsrRequest {
  if (!value || typeof value !== "object") return false;
  const r = value as Partial<FunAsrRequest>;
  if (r.op === "status" || r.op === "install") return true;
  if (!("id" in r) || typeof r.id !== "string" || !/^[a-f0-9-]{36}$/u.test(r.id)) return false;
  if (r.op === "start" || r.op === "stop") return true;
  return (
    r.op === "chunk" &&
    r.pcm instanceof Int16Array &&
    typeof r.final === "boolean" &&
    (r.final ? r.pcm.length <= 9600 : r.pcm.length === 9600)
  );
}

// 仅从本地加载校验过的量化模型。用固定代码和标准输入传 PCM，不将音频、转写或用户参数拼进命令行。
const workerCode = String.raw`
import sys, json, base64
import numpy as np
from funasr_onnx.paraformer_online_bin import Paraformer
from funasr_onnx.utils.postprocess_utils import sentence_postprocess

# 分块后的字符串已被模型去掉首尾空格，直接相加会粘连英文单词。
# 先保留同一句的原始词元，交给模型自己的后处理统一处理空格、中文和 @@ 子词。
class PhraseRecognizer(Paraformer):
    def decode_one(self, *args, **kwargs):
        tokens = super().decode_one(*args, **kwargs)
        self.phrase.extend(tokens)
        return tokens

model=PhraseRecognizer(sys.argv[1], quantize=True, chunk_size=[5,10,5], intra_op_num_threads=2)
model.phrase=[]
cache={}
print('""',flush=True)
for line in sys.stdin.buffer:
    final=line[:1]==b'1'
    samples=np.frombuffer(base64.b64decode(line[1:]), dtype='<i2').astype(np.float32)/32768
    if final and len(samples)<1600:
        samples=np.pad(samples,(0,1600-len(samples)))
    model(samples,param_dict={'cache':cache,'is_final':final})
    text=sentence_postprocess(model.phrase)[0] if model.phrase else ""
    print(json.dumps(text),flush=True)
    if final:
        model.frontend.cache_reset()
        cache={}
        model.phrase.clear()
`;

export function createFunAsrWorker(root: string, onClose?: () => void) {
  const proc = spawn(
    localPython(root),
    ["-I", "-X", "utf8", "-B", "-u", "-c", workerCode, join(root, "model")],
    {
      cwd: root,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    },
  );
  let closed = false;
  let waiting: ((result: FunAsrReply) => void) | undefined;
  let timer: NodeJS.Timeout | undefined;
  const fail: FunAsrReply = { state: "failed" };
  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    waiting?.(fail);
    waiting = undefined;
    proc.stdin.destroy();
    proc.kill();
    onClose?.();
  };
  const request = (packet?: string): Promise<FunAsrReply> => {
    if (closed || waiting) return Promise.resolve(fail);
    return new Promise((resolve) => {
      waiting = resolve;
      timer = setTimeout(stop, packet === undefined ? 45000 : 12000);
      if (packet !== undefined) proc.stdin.write(packet + "\n");
    });
  };
  proc.once("error", stop);
  proc.once("exit", stop);
  proc.stdin.once("error", stop);
  proc.stdout.once("error", stop);
  const ready = request();
  createInterface({ input: proc.stdout }).on("line", (line) => {
    if (!waiting || line.length > 65536) return stop();
    try {
      const text: unknown = JSON.parse(line);
      if (typeof text !== "string") return stop();
      clearTimeout(timer);
      const reply = waiting;
      waiting = undefined;
      reply({ state: "ready", text });
    } catch {
      stop();
    }
  });
  const chunk = (pcm: Int16Array, final: boolean) =>
    request(
      (final ? "1" : "0") +
        Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64"),
    );
  return { ready, chunk, stop };
}
