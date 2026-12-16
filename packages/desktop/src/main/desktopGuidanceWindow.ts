import type { BrowserWindow, Rectangle } from "electron";
import type { GuidanceWindowRequest } from "@zcode/shared";

type Mode = GuidanceWindowRequest["mode"];
const heights = { setup: 310, preview: 408, active: 284 };
const sessions = new WeakMap<object, { id: string; update: (mode: Mode) => boolean }>();

export function isGuidanceWindow(win: object) {
  return sessions.has(win);
}

function place(bounds: Rectangle, area: Rectangle): Rectangle {
  const width = Math.min(bounds.width, area.width),
    height = Math.min(bounds.height, area.height);
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  };
}

// 只借用原窗口，拖动、预览与执行切换不能改写首次进入前的窗口状态。
export function setGuidanceWindow(
  win: BrowserWindow,
  request: GuidanceWindowRequest,
  workArea: (bounds: Rectangle) => Rectangle,
) {
  const existing = sessions.get(win);
  if (existing) return existing.id === request.id && existing.update(request.mode);
  if (request.mode === "restore" || win.isDestroyed()) return false;
  const normal = win.getNormalBounds();
  const [minWidth = 0, minHeight = 0] = win.getMinimumSize();
  const full = win.isFullScreen(),
    maximized = win.isMaximized(),
    pinned = win.isAlwaysOnTop();
  const wc = win.webContents;
  let mode: Mode = request.mode;
  let transition = false;
  let compact = false;

  const dispose = () => {
    sessions.delete(win);
    win.removeListener("closed", dispose);
    win.removeListener("leave-full-screen", resume);
    win.removeListener("unmaximize", resume);
    wc.removeListener("render-process-gone", restore);
    wc.removeListener("did-start-navigation", navigate);
  };
  const restore = () => {
    update("restore");
  };
  const navigate = (e: { isMainFrame: boolean; isSameDocument: boolean }) => {
    if (e.isMainFrame && !e.isSameDocument) restore();
  };
  const resume = () => {
    transition = false;
    update(mode);
  };
  const update = (next: Mode): boolean => {
    if (win.isDestroyed()) {
      dispose();
      return false;
    }
    mode = next;
    // macOS 原生全屏和部分窗口管理器异步退出最大化。等待系统事件，保留最新的收起/恢复意图。
    if (transition) return true;
    if (mode === "restore") {
      try {
        if (compact) {
          if (!pinned) win.setAlwaysOnTop(false);
          win.setMinimumSize(minWidth, minHeight);
          win.setBounds(place(normal, workArea(normal)));
        }
        if (maximized && !win.isMaximized()) win.maximize();
        if (full && !win.isFullScreen()) win.setFullScreen(true);
      } finally {
        dispose();
      }
      return true;
    }
    try {
      if (win.isFullScreen()) {
        transition = true;
        win.once("leave-full-screen", resume);
        win.setFullScreen(false);
        return true;
      }
      if (win.isMaximized()) {
        transition = true;
        win.once("unmaximize", resume);
        win.unmaximize();
        return true;
      }
      const current = win.getBounds();
      const area = workArea(current);
      const zoom = Math.max(1, wc.getZoomFactor());
      const width = Math.round(424 * zoom),
        height = Math.round(heights[mode] * zoom);
      const x = compact ? current.x : area.x + area.width - width - 18;
      const y = compact ? current.y : area.y + 18;
      if (!compact) {
        compact = true;
        win.setMinimumSize(320, 156);
        if (!pinned) win.setAlwaysOnTop(true, "floating");
      }
      win.setBounds(place({ width, height, x, y }, area));
      return true;
    } catch {
      transition = false;
      restore();
      return false;
    }
  };
  sessions.set(win, { id: request.id, update });
  win.once("closed", dispose);
  wc.once("render-process-gone", restore);
  wc.on("did-start-navigation", navigate);
  return update(request.mode);
}
