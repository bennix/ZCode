import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { readFile } from "node:fs/promises";
test("missing model keeps model settings without an upgrade action in either locale", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
    import React from "react";
    import {createRoot} from "react-dom/client";
    import {ChatErrorBanner} from "./packages/ui/src/ChatErrorBanner.tsx";
    import {ZCodeIntlProvider} from "./packages/ui/src/i18n/IntlProvider.tsx";
    createRoot(document.querySelector("main")).render(<ZCodeIntlProvider initialLocale={window.language}>
      <ChatErrorBanner error={{code:"MODEL_CONFIG_MISSING",message:"fixture"}} onDismiss={()=>{}} onOpenModelSettings={()=>window.settings=true}/>
      <ChatErrorBanner error={{code:"400",message:"Insufficient quota available for instant inference. (request_id: example)",detail:"Turn execution failed\\nprovider=zenmux provider_code=400 status=400"}}/>
      <ChatErrorBanner error={{code:"400",message:"Invalid input",detail:"provider=zenmux provider_code=400"}}/>
    </ZCodeIntlProvider>);
   `,
    },
    bundle: true,
    write: false,
    tsconfig: "packages/ui/tsconfig.json",
    platform: "browser",
    jsx: "automatic",
    define: { "import.meta.env": "{}" },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    for (const language of ["zh-CN", "en-US"]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      await page.route("https://fixture.test/", (r) =>
        r.fulfill({ contentType: "text/html", body: "<main></main>" }),
      );
      await page.goto("https://fixture.test/");
      await page.evaluate((lang) => {
        window.language = lang;
      }, language);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      const settings = page.getByRole("button", { name: /^(?:配置|Set)$/i });
      await settings.waitFor();
      assert.doesNotMatch(await page.locator("main").innerText(), /升级|upgrade|开通编程套餐/iu);
      assert.equal(await page.getByRole("button", { name: /升级|upgrade/iu }).count(), 0);
      await settings.click();
      assert.ok(await page.evaluate(() => window.settings));
      const main = await page.locator("main").innerText();
      assert.match(main, language === "zh-CN" ? /即时推理/ : /instant inference/);
      assert.match(main, /Invalid input/);
      assert.doesNotMatch(main, /request_id: example/);
      await page
        .getByRole("button", { name: /展开详情|Show details|Expand details/i })
        .first()
        .click();
      const dialog = await page.getByRole("dialog").innerText();
      assert.match(
        dialog,
        /Insufficient quota available for instant inference.*request_id: example/,
      );
      assert.match(dialog, /provider=zenmux provider_code=400/);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
test("no remaining contextual plan upgrade controls", async () => {
  for (const path of [
    "ChatErrorBanner.tsx",
    "chat-input-toolbar/StartPlanContextBalance.tsx",
    "v4/ConversationQuotaBanner.tsx",
    "v4/useV4SessionQuotaBanner.ts",
    "settings/AutomationsSection.tsx",
    "settings/model-provider-section/StatusCards.tsx",
    "settings/model-provider-section/CodingPlanStatusActions.tsx",
  ]) {
    assert.doesNotMatch(
      await readFile(new URL("../src/" + path, import.meta.url), "utf8"),
      /\b(?:codingPlan|quota\.action)\.upgrade\b/,
      path,
    );
  }
});
