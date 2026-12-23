import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { readFile, symlink, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
export async function applySpeechTestPreferences(page) {
  const locale = process.env.ZENCODE_TEST_APP_LANG;
  const theme = process.env.ZENCODE_TEST_APP_THEME;
  if (!locale && !theme) return;
  // macOS 的系统语言可能覆盖 --lang，在隔离窗口首个组件挂载前选择语言和主题。
  await page.addInitScript(
    ({ locale, theme }) => {
      if (locale) localStorage.setItem("zcode-locale-preference", locale);
      if (theme) localStorage.setItem("zcode-theme", theme);
    },
    { locale, theme },
  );
  await page.reload({ waitUntil: "domcontentloaded" });
}
export async function focusDesktop(page, pid) {
  // CDP 中页面获得焦点不代表原生窗口已激活。只激活本次隔离进程，保留 Main 的真实急停门禁。
  if (process.platform === "darwin") {
    await promisify(execFile)("osascript", [
      "-l",
      "JavaScript",
      "-e",
      `ObjC.import("AppKit");
          const targetPid = ${pid};
          if ($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !== targetPid) {
            const fixtureApp = $.NSRunningApplication.runningApplicationWithProcessIdentifier(targetPid);
            if (!fixtureApp.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)) throw new Error("Cannot focus isolated test app");
          }`,
    ]);
  }
  await page.bringToFront();
  await page.waitForFunction(() => document.hasFocus());
}

export async function prepareSpeech(root, voiceTask, local) {
  const settings = join(root, "home", ".zcode", "v2");
  await mkdir(settings, { recursive: true });
  await writeFile(
    join(settings, "setting.json"),
    JSON.stringify({
      ...(!local ? { speechRecognition: "zenmux" } : {}),
      // 还原铺满工作区的普通窗口，macOS 会报告最大化，但没有可供 unmaximize 恢复的旧尺寸。
      ...(voiceTask && process.platform === "darwin"
        ? { desktopWindowSize: { width: 20000, height: 20000, maximized: false } }
        : {}),
    }),
  );
  if (local) {
    const dir = join(root, "home", ".zcode", "funasr");
    await mkdir(dir, { recursive: true });
    await symlink(process.env.ZEN_FUNASR_ROOT, join(dir, "online-onnx-v1"), "dir");
  }
  if (voiceTask) {
    const dir = join(root, "data", ".zcode", "v2");
    await mkdir(dir, { recursive: true });
    const modelId = "openai/gpt-6.3-astra";
    const providerId = "zenmux";
    const provider = {
      providerId,
      templateId: providerId,
      providerName: "ZenMux",
      config: {
        group: "standard-personal",
        access: { type: "api-key", apiKey: "fixture-only" },
        api: { modelApiTypes: {} },
        personalModelIds: [modelId],
        modelOrder: [modelId],
      },
    };
    const rules = {
      providerModelRules: [{ providerId, modelId, config: { enabled: true } }],
      manualProviderModelRules: [],
    };
    await writeFile(
      join(dir, "provider_config.json"),
      JSON.stringify({
        schemaVersion: 1,
        config: {
          providerOrder: [providerId],
          providerConfigRules: { providerRules: [provider] },
          modelConfigRules: rules,
        },
      }),
    );
  }
}
export async function checkLocalDictation(page, mic, editor, pid) {
  await page.evaluate(
    (data) => {
      const raw = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const samples = Float32Array.from(new Int16Array(raw.buffer), (x) => x / 32768);
      // 测试音源跟采集共用一个 AudioContext 时钟，避免两个实时音频图之间重采样和丢块。
      navigator.mediaDevices.getUserMedia = async (opts) => {
        if (opts.video) throw Error("unexpected screen");
        const ac = new AudioContext({ sampleRate: 16000 });
        const dest = ac.createMediaStreamDestination();
        window.testVoiceTrack = dest.stream.getAudioTracks()[0];
        window.speechDone = false;
        return dest.stream;
      };
      AudioContext.prototype.createMediaStreamSource = function (stream) {
        if (stream.getAudioTracks()[0] !== window.testVoiceTrack) throw Error("unexpected audio");
        const buf = this.createBuffer(1, samples.length + 6400, 16000);
        buf.copyToChannel(samples, 0);
        const source = this.createBufferSource();
        source.buffer = buf;
        source.onended = () => {
          window.speechDone = true;
        };
        window.playFixture = () => source.start();
        return source;
      };
    },
    (await readFile(process.env.ZEN_FUNASR_PCM)).toString("base64"),
  );
  const record = async () => {
    await focusDesktop(page, pid);
    await mic.click();
    await page.getByTestId("stop-voice").waitFor({ timeout: 8000 });
    await page.evaluate(() => window.playFixture());
  };
  await record();
  const preview = page.getByTestId("voice-partial");
  await preview.waitFor({ timeout: 6500 }).catch(async (err) => {
    throw Error(
      JSON.stringify(
        await page.evaluate(async () => ({
          focused: document.hasFocus(),
          track: window.testVoiceTrack?.readyState,
          status: await window.zcode.funAsr({ op: "status" }),
          engine: document.querySelector("[data-testid=composer-mic]")?.title,
        })),
      ),
      { cause: err },
    );
  });
  assert.equal(await page.evaluate(() => window.speechDone), false);
  assert.equal(await editor.innerText(), "Test draft");
  await page.getByTestId("cancel-voice").click();
  await preview.waitFor({ state: "hidden" });
  assert.equal(await editor.innerText(), "Test draft");
  await record();
  await preview.waitFor({ timeout: 7000 });
  await page.waitForFunction(() => window.speechDone);
  await page.getByTestId("stop-voice").click();
  await page.waitForFunction(
    () =>
      document
        .querySelector(".zen-prompt [contenteditable=true]")
        ?.innerText.match(/浏览器|复旦大学|官方网站/u),
    undefined,
    { timeout: 4500 },
  );
  const draft = await editor.innerText();
  assert.match(draft, /Test draft/);
  // 浏览器实时音轨的重采样会使个别字有差异，逐字核验由固定 PCM 的模型测试负责。
  const keys = ["浏览器", "复旦大学", "官方网站"];
  assert.ok(keys.filter((k) => draft.includes(k)).length >= 2);
  assert.ok(keys.every((k) => draft.split(k).length <= 2));
  await editor.fill("Test draft");
}
export async function checkSpeechSettings(page, settings) {
  const select = page.getByTestId("speech-engine");
  await select.waitFor({ timeout: 5000 });
  await select.scrollIntoViewIfNeeded();
  assert.match(await select.innerText(), /FunASR/);
  const bundled = process.platform === "win32" && !!process.env.ZENCODE_PACKAGED_APP_PATH;
  const installed = bundled || !!process.env.ZEN_FUNASR_ROOT;
  if (installed)
    await page
      .getByText(/Paraformer/)
      .first()
      .waitFor();
  if (bundled) assert.equal(await page.getByTestId("speech-install").count(), 0);
  else
    await page
      .getByTestId("speech-install")
      .filter({ hasText: installed ? /检查并修复|Check and repair/ : /安装 FunASR|Install FunASR/ })
      .waitFor();
  if (process.env.ZEN_LIVE_SHOTS)
    await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/settings.png" });
  for (const provider of ["zenmux", "funasr"]) {
    await select.focus();
    await page.keyboard.press("Enter");
    await page.getByTestId("speech-" + provider).click();
    await select
      .filter({ hasText: provider === "zenmux" ? /ZenMux/ : /FunASR/ })
      .waitFor({ timeout: 5000 });
    assert.equal(
      JSON.parse(await readFile(join(settings, "setting.json"), "utf8")).speechRecognition,
      provider,
    );
  }
}

export async function restoreDraftWithoutModel(page, mic) {
  // 复现先打开无模型草稿、后配置密钥的状态。只修改隔离目录内的测试草稿。
  await page.waitForFunction(
    () =>
      Object.keys(localStorage).some(
        (key) =>
          key.startsWith("zcode-v4-composer-drafts:v1:") &&
          JSON.parse(localStorage.getItem(key)).scopes.__draft__?.text === "Test draft",
      ),
    undefined,
    { timeout: 6000 },
  );
  // 旧页面在 pagehide 刷新草稿，必须在新页面初始化时还原，不能在刷新前提前改写。
  await page.addInitScript(() => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith("zcode-v4-composer-drafts:v1:")) continue;
      const file = JSON.parse(localStorage.getItem(key));
      const draft = file.scopes.__draft__;
      if (draft?.text !== "Test draft") continue;
      draft.mode = "build";
      delete draft.modelSelection;
      localStorage.setItem(key, JSON.stringify(file));
    }
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await mic.waitFor({ timeout: 10000 });
}
