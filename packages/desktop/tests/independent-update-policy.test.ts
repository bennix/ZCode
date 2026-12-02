import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { handleSecondInstanceWorkspaceRequest } from "../src/main/desktopSecondInstanceDeepLink.js";

test("second-instance deep links retain directory confirmation under independent updates", () => {
  const confirmation = {} as NonNullable<Parameters<typeof handleSecondInstanceWorkspaceRequest>[0]["workspaceConfirmationCopy"]>;
  let calls = 0;
  assert.equal(handleSecondInstanceWorkspaceRequest({
    additionalData: null,
    argv: ["ZenCode", "zcode://open-workspace?path=%2Ftmp%2Fclassroom"],
    workspaceConfirmationCopy: confirmation,
    logger: { warn() {} },
    handleDeepLink: (_url, options) => {
      calls++;
      assert.equal(options.confirmationCopy, confirmation);
      assert.equal("canOpenWorkspace" in options, false);
      return true;
    },
    handleOpenWorkspacePath: () => { throw new Error("must not handle the deep link twice"); },
  }), true);
  assert.equal(calls, 1);
});

test("production startup has no upstream minimum-version gate and keeps ZenCode release source", async () => {
  const source = await readFile(new URL("../src/main/index.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /maybeBlockStartupForForceUpdate|forceUpdateMainWindowCreationBlocked|forceUpdateGuard/);
  assert.match(source, /ensurePrimaryWindow\("app-ready"\)/);
  const config = JSON.parse(await readFile(new URL("../update-source.json", import.meta.url), "utf8"));
  assert.equal(config.repository, "bennix/ZCode");
});
