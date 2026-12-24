import { demo } from "./fixtures/sky-dive.mjs";
import { startContinuousVoice } from "./fixtures/live-guidance.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
test("Skyfall translates only confirmed commands and sends one bilingual request", async (t) => {
  const { page, id, preview } = await demo(t);
  await page.evaluate(() => {
    window.translateSkyfall = async (p) => {
      stats.translation = p;
      return { text: JSON.stringify({ action: "Open Safari and search for 谷歌的股价" }) };
    };
  });
  await preview("打开 Safari，搜索“谷歌的股价”");
  assert.equal(await page.evaluate(() => stats.translation), undefined);
  await id("execute").click();
  await page.waitForFunction(() => stats.sent.length === 1);
  const report = await page.evaluate(() => ({ call: stats.translation, sent: stats.sent[0].t }));
  assert.equal(report.call.querySource, "skyfall-english");
  assert.equal(report.call.workspacePath, "/fixture");
  assert.equal(report.call.selection.providerId, "zenmux");
  assert.match(report.sent, /Open Safari and search for 谷歌的股价/);
  assert.match(report.sent, /打开 Safari/);
});
test("translation errors leave continuous listening active and stop is local", async (t) => {
  const { page } = await demo(t, true);
  await page.evaluate(() => {
    window.translateSkyfall = async () => {
      stats.calls = (stats.calls ?? 0) + 1;
      return { text: "{}" };
    };
  });
  const { say, sent, live } = await startContinuousVoice(page);
  await say("打开 Finder");
  await live("panel")
    .getByText(/英文转换失败/)
    .waitFor();
  await say("Open Calendar");
  await sent(1);
  await say("停止 listening");
  await live("wave").waitFor({ state: "detached" });
  assert.deepEqual(await page.evaluate(() => [stats.calls, stats.sent.length]), [1, 1]);
});
test("a late translation cannot follow a changed task", async (t) => {
  const { page, preview, id } = await demo(t);
  await page.evaluate(() => {
    window.translateSkyfall = () =>
      new Promise((resolve) => {
        window.releaseTranslation = resolve;
      });
  });
  await preview("打开 Safari");
  await id("execute").click();
  await page.waitForFunction(() => !!window.releaseTranslation);
  await page.evaluate(() => change(null));
  await page.getByText("Open blank task").waitFor();
  await page.evaluate(() => window.releaseTranslation({ text: '{"action":"Open Safari"}' }));
  assert.equal(await page.evaluate(() => stats.sent.length), 0);
});
test("a filler after a send stays local; unclear intent asks for clarification without stopping", async (t) => {
  const { page } = await demo(t, true);
  await page.evaluate(() => {
    window.translateSkyfall = async (p) => {
      stats.calls = (stats.calls ?? 0) + 1;
      return { text: JSON.stringify({ action: p.prompt.endsWith('"那个"') ? "" : "Open Safari" }) };
    };
  });
  const { live, say, sent } = await startContinuousVoice(page);
  await say("打开 Safari");
  await sent(1);
  await say("那嗯");
  await page.waitForFunction(() => stats.finals === 2);
  await say("那个");
  await live("panel")
    .getByText(/没听清要执行的操作/)
    .waitFor();
  assert.deepEqual(await page.evaluate(() => [stats.calls, stats.sent.length]), [2, 1]);
  await say("Open Calendar");
  await sent(2);
  await say("停止监听");
  await live("wave").waitFor({ state: "detached" });
});
