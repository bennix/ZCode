import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseWeixinComputerCommand,
  prepareWeixinComputerCommand,
  weixinComputerTaskPrompt,
  WEIXIN_COMPUTER_PLUGIN_ID,
} from "../src/bots/weixinComputerControl.js";

test("Weixin computer commands distinguish controls, tasks and ordinary text", () => {
  assert.deepEqual(parseWeixinComputerCommand("/电脑 开启"), { kind: "on" });
  assert.deepEqual(parseWeixinComputerCommand("/computer stop"), { kind: "stop" });
  assert.deepEqual(parseWeixinComputerCommand("控制电脑 打开计算器"), {
    kind: "task",
    text: "打开计算器",
  });
  assert.equal(parseWeixinComputerCommand("介绍电脑控制功能"), null);
  assert.match(weixinComputerTaskPrompt("截图"), /真实 Driver.*SendWeixinFile/u);
});

test("computer control shares the workspace plugin owner and cannot cross to a remote host", async () => {
  const changes: any[] = [];
  let enabled = false;
  const plugins = {
    listPlugins: async () => ({ plugins: [{ id: WEIXIN_COMPUTER_PLUGIN_ID, enabled }] }),
    setPluginEnabled: async (params: any) => {
      changes.push(params);
      enabled = params.enabled;
      return { enabled };
    },
  } as any;
  const run = (command: any, extra = {}) =>
    prepareWeixinComputerCommand({
      command,
      workspacePath: "/local",
      running: false,
      plugins,
      ...extra,
    });
  assert.match(((await run({ kind: "task", text: "截图" })) as any).reply, /未开启/);
  await run({ kind: "on" });
  assert.deepEqual(changes[0], {
    workspacePath: "/local",
    pluginId: WEIXIN_COMPUTER_PLUGIN_ID,
    enabled: true,
    scope: "workspace",
  });
  assert.deepEqual(await run({ kind: "task", text: "截图" }), { task: "截图" });
  assert.match(((await run({ kind: "off" }, { running: true })) as any).reply, /先 \/stop/);
  assert.equal(enabled, true);
  assert.match(
    ((await run({ kind: "on" }, { workspaceIdentity: "ssh:other" })) as any).reply,
    /远程项目/,
  );
  assert.equal(changes.length, 1);
  await run({ kind: "off" });
  assert.equal(enabled, false);
});
