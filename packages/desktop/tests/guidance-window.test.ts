import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { BrowserWindow } from "electron";
import { setGuidanceWindow, isGuidanceWindow } from "../src/main/desktopGuidanceWindow.js";
import { attachDesktopWindowSizePersistence } from "../src/main/desktopWindowSize.js";

const workArea = { x: -1600, y: 32, width: 1600, height: 864 };
const normal = { x: -1400, y: 80, width: 1200, height: 780 };
function fixture() {
  const contents = Object.assign(new EventEmitter(), { getZoomFactor: () => 1 });
  const w = Object.assign(new EventEmitter(), {
    webContents: contents,
    bounds: { ...normal },
    minimum: [480, 640],
    top: false,
    max: false,
    full: false,
    isDestroyed: () => false,
    getNormalBounds: () => ({ ...w.bounds }),
    getBounds: () => ({ ...w.bounds }),
    getMinimumSize: () => w.minimum,
    isAlwaysOnTop: () => w.top,
    isMaximized: () => w.max,
    isFullScreen: () => w.full,
    setAlwaysOnTop: (b: boolean) => {
      w.top = b;
    },
    setMinimumSize: (x: number, y: number) => {
      w.minimum = [x, y];
    },
    setFullScreen: (b: boolean) => {
      w.full = b;
    },
    unmaximize: () => {
      w.max = false;
      w.emit("unmaximize");
    },
    maximize: () => {
      w.max = true;
      w.emit("maximize");
    },
    setBounds: (r: typeof normal) => {
      w.bounds = r;
      w.emit("resize");
    },
  });
  const win = w as unknown as BrowserWindow;
  const set = (mode: "setup" | "preview" | "active" | "restore", id = "one") =>
    setGuidanceWindow(win, { id, mode }, () => workArea);
  return { w, set, win };
}
test("compact stages stay on the same screen, preserve moves and never replace the saved normal bounds", async () => {
  const { w, set, win } = fixture();
  const saved: unknown[] = [];
  attachDesktopWindowSizePersistence(win, async (value) => {
    saved.push(value);
  });
  assert.equal(set("setup"), true);
  assert.equal(isGuidanceWindow(win), true);
  assert.ok(w.bounds.width <= 450 && w.bounds.x < 0 && w.bounds.y >= 32 && w.top);
  const small = w.bounds;
  assert.equal(set("preview"), true);
  assert.ok(w.bounds.height > small.height);
  w.bounds.x = -990;
  assert.equal(set("active"), true);
  assert.ok(w.bounds.height < small.height);
  assert.equal(w.bounds.x, -990);
  assert.equal(set("restore", "obsolete"), false);
  assert.equal(set("setup", "other"), false);
  w.emit("maximize");
  assert.deepEqual(saved, []);
  assert.equal(set("restore"), true);
  assert.deepEqual(w.bounds, normal);
  assert.equal(w.top, false);
  assert.deepEqual(w.minimum, [480, 640]);
  assert.equal(isGuidanceWindow(win), false);
  w.emit("close");
});
test("maximized and pinned windows recover on renderer failure; other windows are unaffected", () => {
  const a = fixture(),
    b = fixture();
  a.w.max = true;
  a.w.top = true;
  a.set("setup");
  b.set("setup");
  assert.equal(a.w.max, false);
  a.w.webContents.emit("render-process-gone");
  assert.equal(a.w.max, true);
  assert.equal(a.w.top, true);
  assert.deepEqual(a.w.bounds, normal);
  assert.equal(isGuidanceWindow(b.win), true);
  b.w.webContents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  assert.deepEqual(b.w.bounds, normal);
});
test("full screen transition waits for Electron and handles a close before the event", () => {
  const { w, set } = fixture();
  w.full = true;
  set("setup");
  assert.deepEqual(w.bounds, normal);
  set("restore");
  w.emit("leave-full-screen");
  assert.equal(w.full, true);
  assert.deepEqual(w.bounds, normal);
  w.full = true;
  set("setup");
  w.emit("leave-full-screen");
  assert.ok(w.bounds.width < 480);
  set("restore");
  assert.equal(w.full, true);
});
