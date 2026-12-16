import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
import { bundledFunAsrStatus } from "../src/main/funAsrInstall.ts";
import { createFunAsrWorker, funAsrRoot } from "../src/main/funAsrRuntime.ts";

const resources = process.argv[2];
assert.ok(resources, "Pass the Windows resources directory");
const root = funAsrRoot(resources);
assert.equal((await bundledFunAsrStatus(root)).state, "bundleReady");
// 跨平台打包只校验文件，两个 Windows 构建任务使用实际随包进程做离线推理。
if (process.platform === "win32") {
  const raw = await readFile(join(import.meta.dirname, "../tests/fixtures/funasr-mandarin.pcm"));
  const audio = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
  // 即使构建机预装了开发依赖，测试也不能从系统 PATH 补 DLL，不能依赖开发环境。
  process.env.PATH = join(process.env.SystemRoot || "C:\\Windows", "System32");
  const worker = createFunAsrWorker(root);
  try {
    assert.equal((await worker.ready).state, "ready");
    for (let i = 0; i < 2; i++) {
      let preview = false;
      for (let j = 0; j < audio.length; j += 9600) {
        const final = j + 9600 >= audio.length;
        const result = await worker.chunk(audio.slice(j, j + 9600), final);
        assert.equal(result.state, "ready");
        if (final)
          assert.ok(
            result.text?.includes("复旦大学") && result.text.split("复旦大学").length === 2,
          );
        else if (result.text) preview = true;
      }
      assert.ok(preview);
    }
  } finally {
    worker.stop();
  }
}
