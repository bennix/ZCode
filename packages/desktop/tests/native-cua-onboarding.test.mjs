import assert from "node:assert/strict";
import { test } from "node:test";
import {
  launchNativeMacCuaOnboarding,
  prepareMacGuidanceAccess,
} from "../src/main/nativeCuaOnboarding.ts";

test("control checks current host grants in order and opens only the missing pane", async () => {
  const opened = [];
  let ax = false,
    screen = "denied",
    mic = "denied";
  const native = {
    systemPreferences: {
      isTrustedAccessibilityClient: () => ax,
      getMediaAccessStatus: (type) => (type === "screen" ? screen : mic),
    },
    shell: { openExternal: async (url) => opened.push(url.split("?")[1]) },
  };
  assert.equal(await prepareMacGuidanceAccess("control", native), "accessibility");
  ax = true;
  assert.equal(await prepareMacGuidanceAccess("control", native), "screen");
  screen = "granted";
  assert.equal(await prepareMacGuidanceAccess("control", native), null);
  ax = false;
  assert.equal(await prepareMacGuidanceAccess("screen", native), null);
  assert.equal(await prepareMacGuidanceAccess("microphone", native), "microphone");
  mic = "not-determined";
  assert.equal(await prepareMacGuidanceAccess("microphone", native), null);
  mic = "granted";
  assert.equal(await prepareMacGuidanceAccess("microphone", native), null);
  assert.deepEqual(opened, [
    "Privacy_Accessibility",
    "Privacy_ScreenCapture",
    "Privacy_Microphone",
  ]);
  native.shell.openExternal = async () => {
    throw Error("no settings");
  };
  assert.equal(await prepareMacGuidanceAccess("control", native), "unavailable");
});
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
