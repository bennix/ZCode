import { installGuidanceFixture } from "./fixtures/live-guidance.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

test("window preview is inert, explicit speech uses existing session, interrupt and switch discard late input", async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    page.setDefaultTimeout(10500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await installGuidanceFixture(page);
    const id = (name) => page.getByTestId("live-" + name);
    const speak = async (text) => {
      await page.evaluate((t) => window.speak(t), text);
      await id("words").getByText(text, { exact: true }).waitFor();
    };
    const open = async () => {
      await id("list").click();
      await id("window").selectOption("window:44:0");
      await id("preview").click();
      await id("arm")
        .waitFor()
        .catch(async (e) => {
          throw new Error(
            [
              e.message,
              errors,
              await page.evaluate(() =>
                JSON.stringify([stats.tracks.length, document.querySelector("video").readyState]),
              ),
              await page.locator("body").innerText(),
            ].join(" "),
          );
        });
    };
    await id("list").waitFor();
    assert.equal(await page.evaluate(() => window.stats.queries), 0);
    assert.equal(await id("mode").count(), 0);
    assert.match(await id("panel").innerText(), /ZenMux.*openai\/gpt-6.3-astra/);

    await open();
    await speak("Preview words");
    await id("expand").click();
    await page.waitForFunction(() => stats.mode === "restore");
    assert.ok(await page.evaluate(() => stats.tracks.every((t) => t.readyState === "live")));
    await id("compact").click();
    await page.waitForFunction(() => stats.mode === "preview");
    assert.ok(await page.evaluate(() => document.querySelector("video").srcObject.active));
    await id("insert").click();
    assert.deepEqual(
      await page.evaluate(() => [stats.uploads, stats.sent.length, stats.inserted]),
      [0, 0, "Preview words"],
    );
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true);
    if (process.env.ZEN_LIVE_SHOTS)
      await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/preview.png" });
    await page.setViewportSize({ width: 860, height: 640 });
    await page.evaluate(() => document.documentElement.classList.add("dark", "theme-zai-dark"));
    await id("frames").click();
    await id("read").click();
    await id("arm").click();
    await page.waitForFunction(() => stats.mode === "active");
    await speak("Read the title");
    await page.waitForFunction(() => stats.sent.length === 1);
    await page.evaluate(() => window.complete("old", "stale reply"));
    await page.evaluate(() => window.complete("voice-1", "Fixture title"));
    await page.waitForFunction(() => stats.read === "Fixture title");
    await page.evaluate(() => window.finishReading());
    await speak("Check the heading");
    await page.waitForFunction(() => stats.sent.length === 2);
    await page.evaluate(() => {
      paint();
      busy(true);
    });
    await speak("Look to the left");
    await page.waitForFunction(() => stats.sent.length === 3);
    assert.deepEqual(await page.evaluate(() => stats.sent.map((x) => [x.a, x.d])), [
      [1, undefined],
      [0, undefined],
      [0, "guide"],
    ]);
    assert.equal(await page.evaluate(() => stats.uploads), 1);
    assert.deepEqual(await page.evaluate(() => stats.sent.map((x) => x.target)), [
      { kind: "idle" },
      { kind: "idle" },
      { kind: "guide", foregroundExecutionId: "id" },
    ]);
    if (process.env.ZEN_LIVE_SHOTS)
      await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/live.png" });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await id("preview").waitFor();
    await page.waitForFunction(() => stats.mode === "setup");
    assert.ok(await id("expand").isVisible());
    assert.deepEqual(
      await page.evaluate(() => [
        stats.stops,
        stats.tracks.every((t) => t.readyState === "ended"),
        stats.released,
      ]),
      [1, true, 1],
    );
    await open();
    await id("arm").click();
    await page.evaluate(() => {
      window.late = true;
      return speak("not delivered");
    });
    await page.waitForFunction(() => !!window.resume);
    await page.evaluate(() => window.change("other"));
    await page.waitForFunction(() => stats.tracks.every((t) => t.readyState === "ended"));
    await page.evaluate(() => window.resume());
    assert.equal(await page.evaluate(() => stats.sent.length), 3);
    await page.evaluate(() => {
      window.late = false;
      window.conflict = true;
      busy(false);
    });
    await open();
    assert.equal(await id("arm").isDisabled(), true);
    await id("stop").click();
    await page.evaluate(() => {
      window.conflict = false;
      window.delayAck = true;
    });
    await open();
    await id("arm").click();
    await speak("Test late receipt");
    await page.waitForFunction(() => !!window.ack);
    await page.evaluate(() => {
      window.hotkey("stale");
    });
    assert.ok(await id("stop").isVisible());
    await page.evaluate(() => {
      window.hotkey(window.stopToken);
      window.ack();
    });
    await page.waitForFunction(() => stats.ackStop === true);
    assert.ok(await page.evaluate(() => stats.tracks.every((t) => t.readyState === "ended")));
    await page.evaluate(() => {
      window.delayAck = false;
      window.late = true;
      window.resume = null;
    });

    await open();
    await id("arm").click();
    const first = await page.evaluate(() => stats.sent.length);
    await page.evaluate(() => speak("First buffered phrase"));
    await page.waitForFunction(() => !!window.resume);
    await page.evaluate(() => speak("Next buffered phrase"));
    await id("panel")
      .getByText(/One more phrase is waiting/)
      .waitFor();
    await page.evaluate(() => {
      window.late = false;
      window.resume();
    });
    await page.waitForFunction((n) => stats.sent.length === n + 2, first);
    assert.match(await page.evaluate(() => stats.sent.at(-2).t), /First buffered phrase/);
    assert.match(await page.evaluate(() => stats.sent.at(-1).t), /Next buffered phrase/);
    await id("stop").click();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("compact setup explains the current permission gate without starting capture", async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 424, height: 310 } });
    page.setDefaultTimeout(4000);
    await installGuidanceFixture(page);
    const start = page.getByTestId("live-system-start");
    await start.waitFor();
    await page.evaluate(() => window.setVoiceDraft({ mode: "yolo", planEnabled: true }));
    await start.filter({ hasText: /Exit Plan/ }).click();
    await start.filter({ hasText: /Ask before changes/ }).click();
    await start.filter({ hasText: /Listen and run commands/ }).waitFor();
    await page.evaluate(() => {
      window.changeLocale("zh-CN");
      window.setTaskMode("yolo");
    });
    await page.evaluate(() => busy(true));
    await page.getByText(/当前任务仍处于完全访问/).waitFor();
    await page.waitForFunction(() => stats.busy);
    assert.ok(await start.isDisabled());
    assert.ok(await page.getByTestId("live-expand").isVisible());
    assert.deepEqual(
      await page.evaluate(() => [stats.tracks.length, stats.mode, stats.sent.length]),
      [0, "setup", 0],
    );
    await page.evaluate(() => {
      busy(false);
      window.rejectRestore = true;
    });
    await start.filter({ hasText: /恢复变更前确认/ }).click();
    await page.getByText(/恢复失败/).waitFor();
    await page.evaluate(() => {
      window.rejectRestore = false;
    });
    await start.click();
    await start.filter({ hasText: /开始监听并执行/ }).waitFor();
    assert.deepEqual(
      await page.evaluate(() => [stats.restore.sessionId, stats.restore.mode, stats.sent.length]),
      ["session", "build", 0],
    );
    assert.equal(await page.evaluate(() => stats.tracks.length), 0);
  } finally {
    await browser.close();
  }
});

test("automatic cross-app control listens through pauses, shows live activity and sends once per phrase", async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 424, height: 284 } });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await installGuidanceFixture(page);
    const id = (n) => page.getByTestId("live-" + n);
    const shot = async (n) => {
      if (process.env.ZEN_LIVE_SHOTS)
        await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/auto-" + n + ".png" });
    };
    await id("system-start").waitFor();
    assert.equal(await page.evaluate(() => stats.tracks.length), 0);
    await page.evaluate(() => (window.conflict = true));
    await id("system-start").click();
    await id("panel")
      .getByText(/shortcut is unavailable/)
      .waitFor();
    assert.equal(await page.evaluate(() => stats.tracks.length), 0);
    await page.evaluate(() => (window.conflict = false));
    assert.ok(await id("expand").isVisible());
    assert.equal(await page.evaluate(() => stats.mode), "setup");
    await id("system-start").click();
    await id("wave").waitFor();
    assert.deepEqual(await page.evaluate(() => [stats.queries, stats.tracks.map((t) => t.kind)]), [
      0,
      ["audio"],
    ]);
    await page.evaluate(() => speak("Open the notes app"));
    await id("countdown").waitFor();
    await shot("pause");
    await page.waitForTimeout(2850);
    assert.equal(await page.evaluate(() => stats.asr), 0);
    await page.evaluate(() => speak("Open the notes app and switch to the calendar"));
    await id("countdown").waitFor();
    await page.waitForTimeout(4000);
    assert.equal(await page.evaluate(() => stats.sent.length + stats.asr), 0);
    await page.waitForFunction(() => stats.sent.length === 1);
    const sent = await page.evaluate(() => stats.sent[0]);
    assert.match(sent.t, /across apps/i);
    assert.match(sent.t, /switch to the calendar/);
    assert.doesNotMatch(sent.t, /Fixture document/);
    assert.equal(sent.a, 0);
    await page.evaluate(() => {
      busy(true);
      work("old");
    });
    await page.evaluate(() => work("voice-1"));
    await id("activity")
      .getByText(/Running: Click/)
      .first()
      .waitFor();
    assert.doesNotMatch(await id("panel").innerText(), /private|Unrelated/);
    assert.match(await id("activity").innerText(), /Steps completed: 1/);
    await shot("tools");
    await page.evaluate(() => work("voice-1", "failed", "error"));
    await id("activity")
      .getByText(/Failed/)
      .waitFor();
    await page.evaluate(() => work("voice-1", "completedInterrupted", "cancelled"));
    await id("activity")
      .getByText(/Interrupted/)
      .waitFor();
    await page.evaluate(() => work("voice-1", "running", "pendingApproval"));
    await id("activity")
      .getByText(/Awaiting approval/)
      .waitFor();
    await page.evaluate(() => work("voice-1"));
    await page.evaluate(() => {
      changeLocale("zh-CN");
      document.documentElement.classList.add("dark", "theme-zai-dark");
    });
    await page.evaluate(() => speak("切到日历"));
    await id("countdown").waitFor();
    assert.match(await id("activity").innerText(), /正在执行：单击/);
    await shot("zh");
    await page.waitForFunction(() => stats.sent.length === 2);
    assert.equal(await page.evaluate(() => stats.sent[1].d), "guide");
    await page.evaluate(() => {
      busy(false);
      complete("voice-1", "日历已打开");
    });
    await id("reply").getByText("日历已打开").waitFor();
    await shot("done");
    await page.evaluate(() => speak("noise"));
    await page.waitForFunction(() => stats.asr === 3);
    await id("panel")
      .getByText(/没有识别到语音/)
      .waitFor();
    assert.equal(await page.evaluate(() => stats.sent.length), 2);
    await page.evaluate(() => speak("不要发送"));
    await id("countdown").waitFor();
    await id("stop").click();
    await page.waitForFunction(() => stats.mode === "setup");
    assert.ok(await id("expand").isVisible());
    assert.deepEqual(
      await page.evaluate(() => [
        stats.asr,
        stats.sent.length,
        stats.tracks.every((t) => t.readyState === "ended"),
      ]),
      [3, 2, true],
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("local streaming previews, submits only the final phrase after silence and discards an interrupted phrase", async () => {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 360 } });
    page.setDefaultTimeout(10000);
    await page.addInitScript(() => {
      window.useLocal = true;
    });
    await installGuidanceFixture(page);
    const id = (name) => page.getByTestId("live-" + name);
    await id("system-start").click();
    await id("wave").waitFor();
    await page.evaluate(() => window.speak("test"));
    await id("partial").filter({ hasText: "中间结果" }).waitFor();
    assert.deepEqual(
      await page.evaluate(() => [stats.asr, stats.sent.length, stats.finals ?? 0]),
      [0, 0, 0],
    );
    await page.waitForFunction(() => stats.sent.length === 1);
    const text = await page.evaluate(() => stats.sent[0].t);
    assert.match(text, /打开日历/);
    assert.doesNotMatch(text, /中间结果/);
    await id("partial").waitFor({ state: "hidden" });
    await page.evaluate(() => window.speak("interrupt"));
    await id("partial").waitFor();
    await id("stop").click();
    await page.waitForFunction(() => !stats.localId);
    assert.deepEqual(
      await page.evaluate(() => [
        stats.asr,
        stats.finals,
        stats.sent.length,
        stats.uploads,
        stats.tracks.every((t) => t.readyState === "ended"),
      ]),
      [0, 1, 1, 0, true],
    );
  } finally {
    await browser.close();
  }
});
