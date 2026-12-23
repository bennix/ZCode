import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { build } from "esbuild";

test("window-only discovery and emergency shortcut belong to one main renderer and one capture", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents:
        'export {registerGuidanceIpc} from "./packages/desktop/src/main/desktopGuidanceIpc.ts"; export {handlers,sent,hotkeys,powerMonitor} from "electron";',
    },
    write: false,
    format: "esm",
    platform: "node",
    bundle: true,
    plugins: [
      {
        name: "boundaries",
        setup(builder) {
          builder.onResolve(
            { filter: /^(ws|electron|@zcode\/shared|\.\/resourceManagerWindow\.js)$/ },
            (args) => ({ path: args.path, namespace: "fixture" }),
          );
          builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
            contents:
              path === "ws"
                ? "export class WebSocket {}"
                : path === "electron"
                  ? `import {EventEmitter} from "node:events"; export const screen={},handlers={},sent=[],hotkeys=new Map(),powerMonitor=new EventEmitter();
        export const shell={openExternal:async()=>{}},systemPreferences={isTrustedAccessibilityClient:()=>true,getMediaAccessStatus:()=>"granted"};
        export const ipcMain={handle:(k,f)=>handlers[k]=f,on:(k,f)=>handlers[k]=f};
        export const BrowserWindow={fromWebContents:s=>s,getAllWindows:()=>[{getMediaSourceId:()=>"window:12:0"}]};
        export const globalShortcut={register:(k,f)=>{hotkeys.set(k,f);return true},unregister:k=>hotkeys.delete(k)};
        export const desktopCapturer={getSources:async opts=>{sent.push(opts);return [{id:"screen:0:0",name:"screen"},{id:"window:12:0",name:"ZenCode"},{id:"window:13:0",name:"Fixture"}]}};`
                  : path === "@zcode/shared"
                    ? 'export const PlatformChannels={GuidanceAccess:"access",GuidanceStreamOpen:"open",GuidanceStreamSend:"send",GuidanceStreamEvent:"event",GuidanceWindowMode:"mode",GuidanceWindows:"list",GuidanceClaim:"claim",GuidanceRelease:"release",GuidanceStop:"stop"};'
                    : "export const isMainApplicationWindowWebContents=id=>id===1||id===2;",
          }));
        },
      },
    ],
  });
  const fixture = await import(
    "data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
  fixture.registerGuidanceIpc();
  const { handlers, hotkeys, sent } = fixture;
  const events = [];
  const sender = (id) => {
    const mainFrame = {};
    return {
      sender: Object.assign(new EventEmitter(), {
        id,
        isFocused: () => true,
        mainFrame,
        isDestroyed: () => false,
        send: (...data) => events.push([id, ...data]),
      }),
      senderFrame: mainFrame,
    };
  };
  const a = sender(1),
    b = sender(2),
    token = crypto.randomUUID();
  assert.deepEqual(await handlers.list(sender(3)), []);
  assert.deepEqual(await handlers.list({ ...a, senderFrame: {} }), []);
  assert.equal(sent.length, 0);
  assert.deepEqual(await handlers.list(a), [{ id: "window:13:0", name: "Fixture" }]);
  assert.deepEqual(sent[0].types, ["window"]);
  assert.equal(sent[0].thumbnailSize.width, 0);
  assert.equal(handlers.claim(a, "bad"), false);
  assert.equal(handlers.claim(a, token), true);
  assert.equal(handlers.claim(b, token), false);
  assert.equal(await handlers.access(a, { action: "control", id: token }), null);
  assert.equal(await handlers.access(b, { action: "control", id: token }), "unavailable");
  assert.equal(await handlers.access(a, { action: "control", id: "wrong" }), "unavailable");
  assert.equal(await handlers.access(a, { action: "arbitrary" }), "unavailable");
  assert.equal(
    await handlers.access({ ...a, senderFrame: {} }, { action: "screen" }),
    "unavailable",
  );
  assert.equal(await handlers.access(sender(3), { action: "microphone" }), "unavailable");
  const request = { id: token, provider: "gemini", key: "fixture", model: "fixture" };
  assert.equal(handlers.open(b, request), false);
  assert.equal(handlers.open({ ...a, senderFrame: {} }, request), false);
  assert.equal(handlers.open(a, { ...request, id: "bad" }), false);
  handlers.release(b, token);
  handlers.release(a, crypto.randomUUID());
  const fire = hotkeys.get("Control+Shift+F12");
  fire();
  assert.deepEqual(events, [[1, "stop", token]]);
  a.sender.emit("did-start-navigation", { isMainFrame: false });
  assert.equal(hotkeys.size, 1);
  a.sender.emit("minimize");
  fixture.powerMonitor.emit("lock-screen");
  assert.deepEqual(events.slice(1), [
    [1, "stop", token],
    [1, "stop", token],
  ]);
  a.sender.emit("render-process-gone");
  assert.equal(hotkeys.size, 0);
  assert.equal(handlers.claim(b, token), true);
  fire();
  assert.equal(events.length, 3);
  handlers.release(b, token);
  assert.equal(hotkeys.size, 0);
});
