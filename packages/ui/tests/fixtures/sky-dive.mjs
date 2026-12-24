import { installGuidanceFixture } from "./live-guidance.mjs";
import assert from "node:assert/strict";

import { chromium } from "playwright-core";

export async function demo(t, local = false) {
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
