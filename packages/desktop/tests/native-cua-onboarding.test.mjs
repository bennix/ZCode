import assert from "node:assert/strict";
import { test } from "node:test";
import { launchNativeMacCuaOnboarding } from "../src/main/nativeCuaOnboarding.ts";

test("embedded Driver permissions are requested by the host without launching a standalone app", async () => {
  const urls = [];
  const prompts = [];
  const load = async () => ({
    systemPreferences: {
      isTrustedAccessibilityClient(prompt) {
        prompts.push(prompt);
        return false;
      },
    },
    shell: {
      async openExternal(url) {
        urls.push(url);
      },
    },
  });
  const result = await launchNativeMacCuaOnboarding({ pluginRoot: "unused" }, load);
  assert.equal(result.success, true);
  assert.equal(result.returnedFromSettings, false);
  assert.deepEqual(prompts, [true]);
  assert.match(urls[0], /Privacy_Accessibility$/);
  const controller = new AbortController();
  controller.abort();
  assert.equal(
    (await launchNativeMacCuaOnboarding({ pluginRoot: "unused", signal: controller.signal }, load))
      .canceled,
    true,
  );
  assert.equal(urls.length, 1);
  await launchNativeMacCuaOnboarding(
    { pluginRoot: "unused", initialPermission: "screenRecording" },
    load,
  );
  assert.match(urls[1], /Privacy_ScreenCapture$/);
  assert.deepEqual(prompts, [true, false]);
});
