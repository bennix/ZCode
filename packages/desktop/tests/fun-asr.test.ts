import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { createFunAsrWorker, validFunAsrRequest, funAsrRoot } from "../src/main/funAsrRuntime.js";
import { appSettingsPatchSchema, appSettingsSchema } from "@zcode/shared";
test("default is local, cloud requires a valid explicit settings choice", () => {
  assert.equal(appSettingsSchema.parse({}).speechRecognition, "funasr");
  assert.equal(
    appSettingsPatchSchema.parse({ speechRecognition: "zenmux" }).speechRecognition,
    "zenmux",
  );
  assert.equal(appSettingsPatchSchema.safeParse({ speechRecognition: "auto" }).success, false);
});
test("desktop admission rejects foreign ids, large blocks, invalid final and unknown operations", () => {
  const chunk = { op: "chunk", id: crypto.randomUUID(), pcm: new Int16Array(9600), final: false };
  assert.ok(validFunAsrRequest(chunk));
  for (const patch of [
    { op: "shell" },
    { id: "invalid" },
    { pcm: new Int16Array(9601) },
    { pcm: new Float32Array(10) },
    { final: "yes" },
    { pcm: new Int16Array(2) },
  ])
    assert.equal(validFunAsrRequest({ ...chunk, ...patch }), false);
});
test(
  "local FunASR streams synthetic Mandarin twice with clean caches and stops",
  { skip: !process.env.ZEN_FUNASR_PCM },
  async () => {
    const raw = await readFile(process.env.ZEN_FUNASR_PCM!);
    const pcm = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
    const worker = createFunAsrWorker(funAsrRoot());
    try {
      assert.equal((await worker.ready).state, "ready");
      for (let n = 0; n < 2; n++) {
        let partial = false;
        for (let i = 0; i < pcm.length; i += 9600) {
          const last = i + 9600 >= pcm.length;
          const result = await worker.chunk(pcm.slice(i, i + 9600), last);
          assert.equal(result.state, "ready");
          if (!last && result.text) partial = true;
          if (last) assert.equal(result.text, "请打开浏览器然后搜索复旦大学的官方网站");
        }
        assert.ok(partial);
      }
    } finally {
      worker.stop();
    }
  },
);

test(
  "local voice commands keep English word boundaries across streaming blocks and reset between languages",
  { skip: !process.env.ZEN_SKYDIVE_VOICE_DIR },
  async () => {
    const { join } = await import("node:path");
    const worker = createFunAsrWorker(funAsrRoot());
    try {
      assert.equal((await worker.ready).state, "ready");
      for (const [lang, expected] of [
        ["en", "please click the blue button"],
        ["zh", "请点击蓝色按钮"],
      ] as const) {
        const raw = await readFile(
          join(process.env.ZEN_SKYDIVE_VOICE_DIR!, "skydive-" + lang + ".pcm"),
        );
        const samples = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
        assert.ok(samples.length > 9600);
        for (let i = 0; i < samples.length; i += 9600) {
          const last = i + 9600 >= samples.length;
          const reply = await worker.chunk(samples.slice(i, i + 9600), last);
          assert.equal(reply.state, "ready");
          if (last) assert.equal(reply.text, expected);
        }
      }
    } finally {
      worker.stop();
    }
  },
);

test("both Windows desktop architectures use compatible x64 wheels and a Windows venv", async () => {
  const { pythonPlan } = await import("../src/main/funAsrInstall.js");
  const { localPython } = await import("../src/main/funAsrRuntime.js");
  const windows = pythonPlan("win32");
  assert.equal(windows.uvVersion, "cpython-3.11-windows-x86_64-none");
  for (const version of ["3.10", "3.11", "3.12"])
    assert.ok(windows.accepts(version + " win-amd64\r\n"));
  for (const version of ["3.11 win-arm64", "3.12 win32", "3.13 win-amd64", "3.9 win-amd64"])
    assert.equal(windows.accepts(version), false);
  assert.equal(
    localPython("C:\\用户目录\\Test User", "win32"),
    "C:\\用户目录\\Test User\\venv\\Scripts\\python.exe",
  );
  assert.ok(pythonPlan("darwin").accepts("3.11 macosx-14.0-arm64"));
  assert.ok(pythonPlan("linux").accepts("3.12 linux-x86_64"));
});

test("packaged Windows uses only immutable app resources, including paths with spaces", async () => {
  const { funAsrRoot } = await import("../src/main/funAsrRuntime.js");
  const { bundledFunAsrStatus } = await import("../src/main/funAsrInstall.js");
  const { join } = await import("node:path");
  const root = funAsrRoot(join("离线 应用", "resources"));
  assert.equal(root, join("离线 应用", "resources", "funasr", "online-onnx-v1"));
  assert.equal((await bundledFunAsrStatus(root)).state, "bundleDamaged");
});
