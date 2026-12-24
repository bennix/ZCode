import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

async function launcher(conflict = false) {
  const { outputFiles } = await build({
    stdin: {
      resolveDir: process.cwd(),
      contents:
        'export {installSkyDive} from "./packages/desktop/src/main/desktopSkyDive.ts"; export * from "electron";',
    },
    write: false,
    format: "esm",
    platform: "node",
    bundle: true,
    plugins: [
      {
        name: "fixture",
        setup(b) {
          b.onResolve(
            { filter: /^(electron|@zcode\/shared|\.\/resourceManagerWindow\.js)$/ },
            ({ path }) => ({ path, namespace: "fixture" }),
          );
          b.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
            contents:
              path === "electron"
                ? `import {EventEmitter} from "node:events";
            export const app=new EventEmitter(),ipcMain=new EventEmitter(),windows=[],hotkeys=new Map(),trays=[];
            export const shell={openPath:async()=>""};
            ipcMain.handle=ipcMain.on.bind(ipcMain);
            ipcMain.removeHandler=ipcMain.removeAllListeners.bind(ipcMain);
            export const BrowserWindow={getAllWindows:()=>windows};
            export const nativeImage={createEmpty:()=>({})};
            export class Tray extends EventEmitter { constructor(){super();trays.push(this)} setTitle(){} setToolTip(){} destroy(){this.destroyed=true} }
            export const globalShortcut={register:(key,f)=>{if(${conflict})return false;hotkeys.set(key,f);return true},
              unregister:key=>hotkeys.delete(key)};`
                : path === "@zcode/shared"
                  ? 'export const PlatformChannels={BuiltinSkyfall:"builtin",SkyDiveOpen:"open",SkyDiveReady:"ready"}'
                  : "export const isMainApplicationWindowWebContents=id=>id<3;",
          }));
        },
      },
    ],
  });
  const api = await import(
    "data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64")
  );
  const events = [];
  function add(id) {
    const mainFrame = {};
    const sender = {
      id,
      mainFrame,
      isDestroyed: () => false,
      isCrashed: () => false,
      send: (name) => events.push([id, name]),
    };
    const win = {
      webContents: sender,
      isFocused: () => false,
      isDestroyed: () => false,
      isMinimized: () => false,
      show() {},
      focus() {},
    };
    api.windows.push(win);
    return win;
  }
  const ready = (w, frame = w.webContents.mainFrame) =>
    api.ipcMain.emit("ready", { sender: w.webContents, senderFrame: frame });
  api.installSkyDive(
    async () => {
      add(1);
    },
    { warn() {} },
  );
  return { ...api, add, ready, events };
}

test("SkyDive routes one cold launch to a ready main frame, follows focus and frees only its own key", async () => {
  const f = await launcher();
  f.hotkeys.set("Control+Shift+F12", () => {});
  const open = f.hotkeys.get("Command+Shift+Space");
  await open();
  const w = f.windows[0];
  await f.trays[0].emit("click");
  f.ready(w, {});
  assert.deepEqual(f.events, []);
  f.ready(w);
  f.ready(w);
  assert.deepEqual(f.events, [[1, "open"]]);
  const other = f.add(2);
  f.ready(other);
  f.app.emit("browser-window-focus", {}, other);
  f.app.emit("browser-window-focus", {}, f.add(3));
  await open();
  assert.deepEqual(f.events.at(-1), [2, "open"]);
  f.app.emit("will-quit");
  assert.ok(f.trays[0].destroyed);
  assert.deepEqual([...f.hotkeys.keys()], ["Control+Shift+F12"]);
});
test("a shortcut conflict leaves the menu bar entry usable", async () => {
  const f = await launcher(true);
  f.ready(f.add(1));
  f.trays[0].emit("click");
  assert.deepEqual(f.events, [[1, "open"]]);
  assert.equal(f.hotkeys.size, 0);
});
