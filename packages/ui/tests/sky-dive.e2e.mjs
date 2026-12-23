import { installGuidanceFixture, startContinuousVoice } from "./fixtures/live-guidance.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright-core";

async function demo(t, local = false) {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 424, height: 400 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript((value) => {
    window.launchOnly = true;
    window.useLocal = value;
  }, local);
  await installGuidanceFixture(page);
  const id = (name) => page.getByTestId("sky-" + name);
  const input = id("input");
  await page.waitForFunction(() => !!window.launch);
  assert.equal(await input.count(), 0);
  await page.evaluate(() => launch());
  await input.waitFor();
  const preview = async (value) => {
    await input.fill(value);
    await input.press("Enter");
  };
  const shot = async (name) => {
    if (process.env.ZEN_LIVE_SHOTS)
      await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/sky-" + name + ".png" });
  };
  return { page, id, input, preview, shot };
}
test("launcher focuses a single local composer, preview never opens devices or sends text", async (t) => {
  const { page, id, input, preview, shot } = await demo(t);
  assert.ok(await input.evaluate((el) => el === document.activeElement));
  await shot("light");
  await preview("12 * 3");
  assert.equal(await id("answer").innerText(), "36");
  await id("insert").click();
  assert.equal(await page.evaluate(() => stats.inserted), "36");
  await id("edit").click();
  await preview("Open Notes and then send the note");
  assert.ok(await id("execute").isDisabled());
  await id("confirm").check();
  assert.ok(await id("execute").isEnabled());
  await page.getByTestId("live-expand").click();
  await page.setViewportSize({ width: 880, height: 640 });
  await shot("wide");
  await page.evaluate(() => launch());
  await page.waitForFunction(() => stats.mode === "setup");
  assert.equal(await id("execute").count(), 1);
  await id("edit").click();
  await page.setViewportSize({ width: 350, height: 400 });
  await page.evaluate(() => {
    changeLocale("zh-CN");
    document.documentElement.classList.add("dark", "theme-zai-dark");
  });
  await preview("打开备忘录，然后删除草稿");
  assert.ok(await id("execute").isDisabled());
  assert.equal(
    await page.getByTestId("live-panel").evaluate((e) => e.scrollWidth <= e.clientWidth),
    true,
  );
  await shot("dark");
  await page.evaluate(() => busy(true));
  await id("execute").waitFor({ state: "detached" });
  await page.evaluate(() => change("blocked"));
  await page.evaluate(() => launch());
  await page.waitForFunction(() => stats.blocked);
  assert.deepEqual(
    await page.evaluate(() => [
      stats.sent.length,
      stats.queries,
      stats.uploads,
      stats.tracks.length,
      stats.asr,
      stats.released,
    ]),
    [0, 0, 0, 0, 0, 0],
  );
});
test("a draft without a model can choose one inside the Safari preview and submit exactly once", async (t) => {
  const { page, id, input, preview, shot } = await demo(t);
  await page.evaluate(() => setVoiceDraft({ modelSelection: null }));
  await id("model").waitFor();
  await preview("打开 Safari");
  await id("edit").waitFor();
  assert.equal(await id("execute").count(), 0);
  await shot("model-preview");
  await id("model").selectOption({ label: "zenmux · openai/gpt-6.3-astra" });
  await input.waitFor();
  assert.equal(await input.inputValue(), "打开 Safari");
  assert.deepEqual(
    await page.evaluate(() => [stats.selection, stats.sent.length, stats.tracks.length]),
    [{ providerId: "zenmux", modelId: "openai/gpt-6.3-astra" }, 0, 0],
  );
  await input.press("Enter");
  await id("execute").click();
  await page.waitForFunction(() => stats.sent.length === 1);
  assert.match(await page.evaluate(() => stats.sent[0].t), /打开 Safari/);
});
test("listening waits for explicit selection and start, and stops the mic", async (t) => {
  const { page, id } = await demo(t, true);
  await page.evaluate(() => setVoiceDraft({ modelSelection: null }));
  await id("model").selectOption({ label: "zenmux · openai/gpt-6.3-astra" });
  const start = page.getByTestId("live-system-start");
  await start.waitFor();
  assert.equal(await page.evaluate(() => stats.tracks.length), 0);
  await start.click();
  await page.getByTestId("live-wave").waitFor();
  await page.getByTestId("live-stop").click();
  assert.deepEqual(
    await page.evaluate(() => [stats.tracks.map((t) => t.readyState), stats.sent.length]),
    [["ended"], 0],
  );
});
test("a failed catalog can reload and an empty one links to model settings", async (t) => {
  const { page, id, preview } = await demo(t);
  await page.evaluate(() => setVoiceDraft({ modelSelection: null, catalog: { status: "error" } }));
  await id("reload").click();
  await id("settings").waitFor();
  await preview("Open Safari");
  await id("settings").click();
  assert.deepEqual(
    await page.evaluate(() => [stats.settings, stats.tracks.length, stats.sent.length]),
    [true, 0, 0],
  );
});
test("instant inference rejection is scoped to this turn and never resubmitted", async (t) => {
  const { page, id, preview } = await demo(t);
  await preview("Open Safari");
  await id("execute").click();
  await page.waitForFunction(() => stats.sent.length === 1);
  await page.evaluate(() => {
    window.failure = {
      at: 22,
      detail: "provider=zenmux provider_code=400",
      message: "Insufficient quota available for instant inference. (request_id: example)",
    };
    rejectInstant("voice-1", 21);
  });
  const activity = page.getByTestId("live-activity");
  await activity.waitFor();
  assert.doesNotMatch(await activity.innerText(), /instant inference/i);
  await page.evaluate(() => rejectInstant("voice-1", 22));
  await activity.getByText(/instant inference/i).waitFor();
  await page.evaluate(() => changeLocale("zh-CN"));
  await activity.getByText(/即时推理/).waitFor();
  assert.doesNotMatch(await activity.innerText(), /request_id/);
  assert.equal(await page.evaluate(() => stats.sent.length), 1);
});
test("Mac settings are opened only at execution, with the original command kept for explicit retry", async (t) => {
  const { page, id, input, preview, shot } = await demo(t);
  await page.evaluate(() => {
    changeLocale("zh-CN");
    window.missing = { control: "accessibility", screen: "screen" };
  });
  await preview("打开 Safari");
  assert.equal(await page.evaluate(() => stats.permissionChecks), undefined);
  await id("execute").click();
  await page.getByText(/辅助功能/).waitFor();
  await shot("access");
  assert.equal(await input.inputValue(), "打开 Safari");
  await page.evaluate(() => {
    window.missing.control = "screen";
    window.dispatchEvent(new Event("focus"));
  });
  await input.press("Enter");
  await id("execute").click();
  await page.getByText(/屏幕录制/).waitFor();
  await page.getByTestId("live-list").click();
  await page.waitForFunction(() => stats.permissionChecks.length === 3);
  assert.deepEqual(
    await page.evaluate(() => [
      stats.permissionChecks,
      stats.sent.length,
      stats.uploads,
      stats.queries,
      stats.tracks.length,
      stats.released,
    ]),
    [["control", "control", "screen"], 0, 0, 0, 0, 2],
  );
  await page.evaluate(() => (window.missing = {}));
  await input.press("Enter");
  await id("execute").click();
  await page.waitForFunction(() => stats.sent.length === 1);
});
test("denied microphone opens its own settings, and a cancelled access check never sends", async (t) => {
  const { page, id, preview } = await demo(t, true);
  await page.evaluate(() => {
    window.micDenied = true;
    window.missing = { microphone: "microphone" };
  });
  await id("mic").click();
  await page.waitForFunction(() => stats.permissionChecks?.length === 1);
  await page.getByTestId("live-system-start").click();
  await page.waitForFunction(() => stats.permissionChecks.length === 2);
  await page.evaluate(() => (window.holdPermission = true));
  await preview("Open Safari");
  await id("execute").click();
  await page.waitForFunction(() => !!window.releasePermission);
  await page.getByTestId("live-stop").click();
  await page.evaluate(() => releasePermission());
  await id("input").waitFor();
  assert.deepEqual(
    await page.evaluate(() => [stats.permissionChecks, stats.sent.length, stats.tracks.length]),
    [["microphone", "microphone", "control"], 0, 0],
  );
});
test("text requires a verified route, uses one live turn, and scopes stop to its ACK", async (t) => {
  const { page, id, preview } = await demo(t);
  await preview("Open Notes");
  await page.evaluate(() => (window.conflict = true));
  await id("execute").click();
  await page.getByText(/shortcut is unavailable/).waitFor();
  assert.equal(await page.evaluate(() => stats.sent.length), 0);
  assert.equal(await id("input").inputValue(), "Open Notes");
  await page.evaluate(() => (window.conflict = false));
  await preview("Open Notes");
  await id("execute").evaluate((el) => {
    el.click();
    el.click();
  });
  await page.waitForFunction(() => stats.sent.length === 1);
  const sent = await page.evaluate(() => stats.sent[0]);
  assert.match(sent.t, /plugin:\/\/computer-use@zcode-plugins-official/);
  assert.match(sent.t, /Open Notes/);
  assert.deepEqual(sent.target, { kind: "idle" });
  await page.evaluate(() => complete("voice-1", "Opened Notes"));
  await page.getByTestId("live-reply").getByText("Opened Notes").waitFor();
  await id("back").click();
  await page.evaluate(() => {
    busy(true);
    work("current");
    window.delayAck = true;
  });
  await preview("Send the note");
  await id("confirm").check();
  await id("execute").click();
  await page.waitForFunction(() => !!window.ack);
  await page.evaluate(() => hotkey(stopToken));
  await page.evaluate(() => ack());
  await page.waitForFunction(() => stats.ackStop);
  assert.deepEqual(await page.evaluate(() => stats.sent.map((x) => x.target)), [
    { kind: "idle" },
    { kind: "guide", foregroundExecutionId: "id" },
  ]);
  assert.deepEqual(
    await page.evaluate(() => [stats.stops, stats.tracks.length, stats.uploads]),
    [0, 0, 0],
  );
});
test("a route change while acquiring stop cancels delivery, and another modal blocks the launcher", async (t) => {
  const { page, id, input, preview } = await demo(t);
  await preview("Review this document");
  await page.evaluate(() => (window.delayLease = true));
  await id("execute").click();
  await page.waitForFunction(() => !!window.granted);
  await page.evaluate(() => busy(true));
  // React 提交新快照后再放行 IPC 回执，否则两次 evaluate 可能都早于这次提交。
  await page.waitForFunction(() => stats.busy);
  await page.evaluate(() => granted());
  await input.waitFor();
  assert.equal(await page.evaluate(() => stats.sent.length), 0);
  assert.equal(await page.evaluate(() => stats.released), 1);
  await page.getByTestId("live-close").click();
  await page.evaluate(() => {
    document.body.appendChild(document.createElement("dialog")).showModal();
    launch();
  });
  assert.equal(await page.evaluate(() => stats.blocked), true);
  assert.equal(await input.count(), 0);
});
test("opening a blank task carries only unsent words, never a confirmation", async (t) => {
  const { page, id, input, preview } = await demo(t);
  await page.evaluate(() => change(null));
  await page.getByText("Open blank task").waitFor();
  await preview("Delete old reminders");
  await id("setup").click();
  await input.waitFor();
  assert.equal(await input.inputValue(), "Delete old reminders");
  await input.press("Enter");
  assert.ok(await id("execute").isDisabled());
  await id("confirm").check();
  await page.evaluate(() => setVoiceDraft({ planEnabled: true }));
  await id("execute").waitFor({ state: "detached" });
  assert.ok(await input.isVisible());
  assert.equal(await page.evaluate(() => stats.sent.length), 0);
});
test("continuous FunASR keeps one mic through turn changes, blocked input, 25 phrases and six minutes", async (t) => {
  const { page, shot } = await demo(t, true);
  const { live, say, sent } = await startContinuousVoice(page);
  await say("打开日历");
  await sent(1);
  await page.evaluate(() => busy(true));
  await page.waitForFunction(() => stats.busy);
  await say("切换视图");
  await sent(2);
  await page.evaluate(() => {
    window.finalWords = "不要改发";
    feed(true, 8);
    busy(false);
  });
  await page.waitForFunction(() => !stats.busy);
  await page.evaluate(() => feed(false, 80));
  await live("panel")
    .getByText(/仍在监听/)
    .waitFor();
  assert.equal(await page.evaluate(() => stats.sent.length), 2);
  await shot("continued");
  await page.evaluate(() => (window.blockSend = true));
  await say("被拒绝的一句");
  await live("words").filter({ hasText: "被拒绝的一句" }).waitFor();
  await page.evaluate(() => {
    window.blockSend = false;
    window.failSend = true;
  });
  await say("未获回执");
  await live("panel")
    .getByText(/未确认/)
    .waitFor();
  await page.evaluate(() => (window.failSend = false));
  await page.clock.fastForward(360000);
  for (let i = 3; i <= 25; i++) {
    await say("下一句" + i);
    await sent(i);
  }
  assert.deepEqual(
    await page.evaluate(() => [
      stats.tracks.map((t) => t.readyState),
      stats.released,
      stats.sent[1].target.kind,
      stats.sent[2].target.kind,
    ]),
    [["live"], 0, "guide", "idle"],
  );
  await say("停止");
  await live("system-start").waitFor();
  assert.deepEqual(
    await page.evaluate(() => [stats.tracks[0].readyState, stats.released, stats.sent.length]),
    ["ended", 1, 25],
  );
});
test("pending speech cannot migrate to another turn, but cancellation still works", async (t) => {
  const { page } = await demo(t, true);
  const { live, queue } = await startContinuousVoice(page);
  await page.evaluate(() => {
    window.delayAck = true;
    busy(true);
  });
  await page.waitForFunction(() => stats.busy);
  await queue("等待中的指令", 1, false);
  await live("panel")
    .getByText(/仍在监听/)
    .waitFor();
  assert.equal(await page.evaluate(() => stats.sent.length), 1);
  await queue("取消", 2, true);
  await live("system-start").waitFor();
  assert.deepEqual(
    await page.evaluate(() => [
      stats.sent.length,
      stats.stops,
      stats.released,
      stats.tracks[0].readyState,
    ]),
    [2, 1, 1, "ended"],
  );
});
test("local push-to-dictate only fills the editable SkyDive field", async (t) => {
  const { page, id, input } = await demo(t, true);
  await id("mic").click();
  await page.waitForFunction(() => stats.tracks.length === 1);
  await page.evaluate(() => speak("打开日历"));
  await id("mic").click();
  await page.waitForFunction(
    () => document.querySelector('[data-testid="sky-input"]').value === "打开日历",
  );
  await input.press("Enter");
  assert.ok(await id("execute").isEnabled());
  assert.deepEqual(
    await page.evaluate(() => [
      stats.tracks.every((t) => t.readyState === "ended"),
      stats.asr,
      stats.sent.length,
      stats.queries,
    ]),
    [true, 0, 0, 0],
  );
});
