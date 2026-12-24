import test from "node:test";
import assert from "node:assert/strict";
import { connectSkyfall } from "../src/settings/skyfall.js";
test("built-in app launches first and stdio preserves spaces", async () => {
  const path = "/Applications/ZenCode Dev.app/Contents/Helpers/Skyfall.app/Contents/MacOS/Skyfall";
  const calls: unknown[] = [];
  await connectSkyfall(
    async () => {
      calls.push("open");
      return path;
    },
    () => true,
    async (config) => {
      calls.push(config);
    },
  );
  assert.deepEqual(calls, ["open", { type: "stdio", command: path, args: ["--mcp"] }]);
});
test("failed launch, existing configuration or a changed workspace never writes", async () => {
  const save = async () => assert.fail("unexpected save");
  await connectSkyfall(
    async () => "/app",
    () => false,
    save,
  );
  await assert.rejects(
    connectSkyfall(
      async () => null,
      () => true,
      save,
    ),
  );
});

import { createSettingsPageConfig, SETTINGS_SECTIONS } from "../src/settings/settingsPageConfig.js";
test("only macOS shows Skyfall next to Computer Use in basic settings", () => {
  const mac = createSettingsPageConfig({ isDesktop: true, isMacDesktop: true }).settingsSections;
  const index = mac.findIndex((s) => s.id === "computerUse");
  assert.ok(index >= 0);
  assert.equal(mac[index + 1]?.id, "skyfall");
  assert.equal(mac[index + 1]?.groupId, "basics");
  for (const sections of [
    SETTINGS_SECTIONS,
    ...[{}, { isDesktop: true }, { isDesktop: true, isWindowsDesktop: true }].map(
      (options) => createSettingsPageConfig(options).settingsSections,
    ),
  ]) {
    assert.ok(!sections.some((section) => section.id === "skyfall"));
  }
});
