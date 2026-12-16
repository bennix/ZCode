import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import electron from "electron";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright-core";

const repoRoot = resolve(import.meta.dirname, "../../..");

async function freePort() {
  const server = createServer();
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  await new Promise((closed) => server.close(closed));
  return address.port;
}

test("dictation cancellation, keyboard focus and MCP selection preserve the draft on narrow screens", () =>
  runDesktop(false));

test("local blank task stays in live setup, microphone starts only on consent and stops during countdown", () =>
  runDesktop(true));

async function runDesktop(voiceTask) {
  const root = await mkdtemp(join(tmpdir(), "zen-voice-e2e-"));
  const port = await freePort();
  const requestedExecutable = process.env.ZENCODE_PACKAGED_APP_PATH?.trim();
  const packagedExecutable = requestedExecutable
    ? isAbsolute(requestedExecutable)
      ? requestedExecutable
      : resolve(repoRoot, requestedExecutable)
    : undefined;
  if (packagedExecutable) await access(packagedExecutable);
  let recentOutput = "";
  const configDir = join(root, "home", ".zcode", "cli");
  await mkdir(configDir, { recursive: true });
  const server = {
    type: "stdio",
    command: process.execPath,
    args: [join(repoRoot, "packages/desktop/tests/fixtures/composer-mcp.mjs")],
  };
  await writeFile(
    join(configDir, "config.json"),
    JSON.stringify({ mcp: { servers: { lab: server, hidden: { ...server, enabled: false } } } }),
  );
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
  const child = spawn(
    packagedExecutable || electron,
    [
      ...(packagedExecutable ? [] : [join(repoRoot, "packages/desktop")]),
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--remote-debugging-port=${port}`,
      // 根因：CI 的 Xvfb runner 未配置 SUID sandbox helper；只对该测试进程关闭沙箱。
      ...(process.env.ZENCODE_TEST_DISABLE_SANDBOX === "1" ? ["--no-sandbox"] : []),
      ...(process.env.ZENCODE_TEST_APP_LANG ? [`--lang=${process.env.ZENCODE_TEST_APP_LANG}`] : []),
    ],
    {
      // 已安装应用若从 checkout 启动，findUpward 可能借到源码 Agent，掩盖包内资源故障。
      cwd: packagedExecutable ? root : repoRoot,
      env: {
        ...process.env,
        HOME: join(root, "home"),
        ZCODE_DATA_BASE_DIR: join(root, "data"),
        ZCODE_DESKTOP_APPLICATION_NAME: "ZenCode Voice E2E",
        ZCODE_DESKTOP_HOME_DIR: join(root, "home"),
        ZCODE_DESKTOP_USER_DATA_DIR: join(root, "user"),
        ZCODE_DESKTOP_SESSION_DATA_DIR: join(root, "session"),
        ZCODE_DISABLE_FIXED_REMOTE_DEBUGGING_PORT: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      recentOutput = (recentOutput + chunk.toString()).slice(-8_000);
    });
  }
  let browser;
  let page;
  try {
    for (let attempt = 0; attempt < 150; attempt++) {
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 1_000 });
        break;
      } catch {
        if (child.exitCode !== null || child.signalCode !== null) break;
        await new Promise((wait) => setTimeout(wait, 200));
      }
    }
    // 根因待实机日志确认：10 秒无 CDP 可能是首次解包慢，也可能是子进程退出；保留有界诊断。
    assert.ok(
      browser,
      `Electron did not expose CDP (exit=${child.exitCode}, signal=${child.signalCode}): ${recentOutput}`,
    );
    const context = browser.contexts()[0];
    // 根因：CDP 端口先于首个 BrowserWindow 可用；等待页面事件，避免把正常启动误判为无窗口。
    page = context?.pages()[0] ?? (await context?.waitForEvent("page", { timeout: 30_000 }));
    assert.ok(page, "desktop window did not open");
    const welcome = voiceTask
      ? page.getByText(/^(?:跳过|Skip)$/)
      : page.getByRole("heading", { name: /^(?:欢迎来到 ZenCode|Welcome to ZenCode)$/ });
    await welcome.waitFor();
    if (process.env.ZENCODE_TEST_APP_LANG === "zh-CN") {
      // macOS 的系统语言可能覆盖 --lang，隔离 profile 需要在首个组件挂载前显式选择语言。
      await page.addInitScript(() => localStorage.setItem("zcode-locale-preference", "zh-CN"));
      await page.reload({ waitUntil: "domcontentloaded" });
      await welcome.waitFor();
    }
    if (!voiceTask) await page.getByText(/^(?:暂时跳过|Skip for now)$/).click();
    for (let step = 0; step < 3; step++) {
      await page.getByText(/^(?:跳过|Skip)$/).click();
    }
    const mic = page.locator('[data-testid="composer-mic"]').first();
    await mic.waitFor({ timeout: 10000 });
    const editor = page.locator(".zen-prompt [contenteditable=true]").first();
    await editor.fill("Test draft");
    const guidance = page.getByTestId("composer-live").first();
    const boundsBefore = await page.evaluate(() => [window.outerWidth, window.outerHeight]);
    await page.bringToFront();
    await page.waitForFunction(() => document.hasFocus());
    await guidance.click();
    await page.getByTestId("live-list").waitFor();
    assert.equal(await page.getByTestId("live-arm").count(), 0);
    const compact = page.getByTestId("live-panel");
    const waitCompact = () =>
      page
        .waitForFunction(() => window.outerWidth < 480 && window.outerHeight < 400, undefined, {
          timeout: 6000,
        })
        .catch(async (error) => {
          const state = await compact.evaluate((el) => ({
            modal: el.matches(":modal"),
            focused: document.hasFocus(),
            title: el.getAttribute("aria-label"),
            width: outerWidth,
            height: outerHeight,
          }));
          throw new Error(JSON.stringify(state), { cause: error });
        });
    await waitCompact();
    assert.ok(await compact.evaluate((el) => el.matches(":modal")));
    if (process.env.ZENCODE_TEST_APP_LANG === "zh-CN")
      assert.equal(await compact.getAttribute("aria-label"), "实时协作");
    if (voiceTask) {
      await page.evaluate(() => {
        const ac = new AudioContext(),
          dest = ac.createMediaStreamDestination(),
          source = ac.createOscillator(),
          gain = ac.createGain();
        gain.gain.value = 0;
        source.connect(gain);
        gain.connect(dest);
        source.start();
        navigator.mediaDevices.getUserMedia = async (opts) => {
          if (opts.video) throw Error("Unexpected video");
          window.testVoiceTrack = dest.stream.getAudioTracks()[0];
          return dest.stream;
        };
        window.beep = async () => {
          await ac.resume();
          gain.gain.value = 0.1;
          setTimeout(() => (gain.gain.value = 0), 500);
        };
      });
      const start = page.getByTestId("live-system-start");
      await start.filter({ hasText: /Open blank task|打开空白任务/ }).click({ timeout: 15000 });
      await start
        .and(page.locator(":enabled"))
        .filter({
          hasText: /Enable computer control|启用控制电脑|Listen and run commands|开始监听并执行/,
        })
        .waitFor({ timeout: 8500 });
      if (/Enable computer control|启用控制电脑/.test(await start.innerText())) await start.click();
      await waitCompact();
      assert.equal(await page.evaluate(() => !!window.testVoiceTrack), false);
      // CDP 中页面获得焦点不代表原生窗口已激活。只激活本次隔离进程，保留 Main 的真实急停门禁。
      if (process.platform === "darwin") {
        await promisify(execFile)("osascript", [
          "-l",
          "JavaScript",
          "-e",
          `ObjC.import("AppKit");
          const targetPid = ${child.pid};
          if ($.NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier !== targetPid) {
            const fixtureApp = $.NSRunningApplication.runningApplicationWithProcessIdentifier(targetPid);
            if (!fixtureApp.activateWithOptions($.NSApplicationActivateIgnoringOtherApps)) throw new Error("Cannot focus isolated test app");
          }`,
        ]);
      }
      await page.bringToFront();
      await page.waitForFunction(() => document.hasFocus());
      await start
        .filter({ hasText: /Listen and run commands|开始监听并执行/ })
        .click({ timeout: 8000 });
      await page
        .getByTestId("live-wave")
        .waitFor({ timeout: 5000 })
        .catch(async (error) => {
          throw new Error(
            JSON.stringify({
              message: (await compact.isVisible()) ? await compact.innerText() : "closed",
              track: await page.evaluate(() => window.testVoiceTrack?.readyState),
            }),
            { cause: error },
          );
        });
      await page.evaluate(() => window.beep());
      await page.getByTestId("live-countdown").waitFor({ timeout: 3000 });
      if (process.env.ZEN_LIVE_SHOTS)
        await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/desktop-wave.png" });
      await page.getByTestId("live-stop").click();
      assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), "ended");
      assert.equal(await editor.innerText(), "Test draft");
      return;
    }
    if (process.env.ZEN_LIVE_SHOTS)
      await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/native.png" });
    await page.getByTestId("live-expand").click();
    const restored = () =>
      page.waitForFunction(
        ([width, height]) => window.outerWidth === width && window.outerHeight === height,
        boundsBefore,
      );
    await restored();
    await page.getByTestId("live-compact").click();
    await waitCompact();
    await page.getByTestId("live-close").click();
    await restored();
    assert.equal(await editor.innerText(), "Test draft");
    await mic.click();
    await page.locator("[data-voice=recording]").waitFor({ timeout: 8000 });
    const stop = page.getByTestId("stop-voice");
    await stop.waitFor({ state: "visible", timeout: 2500 });
    assert.match(await stop.innerText(), /停止并转写|Stop and transcribe/);
    assert.match(await page.getByTestId("cancel-voice").innerText(), /取消|Cancel/);
    await page.getByTestId("cancel-voice").click();
    await stop.waitFor({ state: "hidden" });
    assert.equal(await editor.innerText(), "Test draft");
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page
        .locator(".zen-prompt")
        .first()
        .evaluate((node) => getComputedStyle(node, "::after").animationName),
      "none",
    );
    await page.emulateMedia({ reducedMotion: "no-preference" });
    assert.equal(
      await page
        .locator(".zen-prompt")
        .first()
        .evaluate((node) => getComputedStyle(node, "::after").animationName),
      "zen-orbit",
    );
    const cd = await page.context().newCDPSession(page);
    await cd.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 804,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.waitForFunction(
      () => {
        const root = document.querySelector(".zen-prompt");
        const actions = root?.querySelector("[data-composer-trailing-actions]");
        const controls = root?.querySelectorAll("[data-composer-leading-actions] button");
        if (!actions || !controls?.length) return false;
        const edge = root.getBoundingClientRect().right;
        return (
          edge <= 390 &&
          Array.from(controls).every((button) => button.getBoundingClientRect().right <= edge)
        );
      },
      undefined,
      { timeout: 4000 },
    );
    // 浅色窄屏下原来的停止方块与背景同色。验证两个入口及提前释放麦克风。
    await page.evaluate(() => {
      const root = document.documentElement;
      root.classList.remove("dark", "theme-zai-dark");
      root.classList.add("theme-zai-light");
      const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (options) => {
        const stream = await getMedia(options);
        window.testVoiceTrack = stream.getAudioTracks()[0];
        return stream;
      };
    });
    await mic.click();
    await stop.waitFor({ state: "visible", timeout: 5000 });
    const bounds = await stop.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390);
    assert.ok(
      await mic.evaluate((node) => {
        const style = getComputedStyle(node);
        return (
          style.backgroundColor !== "rgba(0, 0, 0, 0)" && style.color !== style.backgroundColor
        );
      }),
    );
    assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), "live");
    await stop.click();
    await stop.waitFor({ state: "hidden", timeout: 3000 });
    assert.equal(await page.evaluate(() => window.testVoiceTrack.readyState), "ended");
    await page.locator("[data-voice=idle]").first().waitFor({ timeout: 5000 });
    assert.equal(await editor.innerText(), "Test draft");
    await page.getByTestId("composer-mcp").first().click();
    const tools = page.getByTestId("mcp-tools");
    await tools.getByText("get_code", { exact: true }).first().waitFor({ timeout: 20000 });
    assert.doesNotMatch(await tools.innerText(), /hidden/);
    const box = await tools.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 390);
    await tools.getByText("get_code", { exact: true }).click();
    await tools.waitFor({ state: "hidden" });
    assert.match(await editor.innerText(), /Test draft.*lab.*get_code/s);
    assert.ok(await editor.evaluate((node) => document.activeElement === node));
  } finally {
    await browser?.close();
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await new Promise((exit) => child.once("exit", exit));
    }
    // 根因：Windows 的插件工作目录句柄可能在 Electron 退出后短暂占用；有界重试保留真实失败。
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
