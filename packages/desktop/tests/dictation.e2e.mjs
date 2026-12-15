import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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

test("dictation cancellation, keyboard focus and MCP selection preserve the draft on narrow screens", async () => {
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
  const child = spawn(
    packagedExecutable || join(repoRoot, "node_modules/.bin/electron"),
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
    await page
      .getByRole("heading", { name: /^(?:欢迎来到 ZenCode|Welcome to ZenCode)$/ })
      .waitFor();
    await page.getByText(/^(?:暂时跳过|Skip for now)$/).click();
    for (let step = 0; step < 3; step++) {
      await page.getByText(/^(?:跳过|Skip)$/).click();
    }
    const mic = page.locator('[data-testid="composer-mic"]').first();
    await mic.waitFor({ timeout: 10000 });
    const editor = page.locator(".zen-prompt [contenteditable=true]").first();
    await editor.fill("Test draft");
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
});
