import type { BrowserWindow, Rectangle, Screen } from "electron";
import type { GuidanceWindowRequest } from "@zcode/shared";

type Mode = GuidanceWindowRequest["mode"];
const heights = { setup: 400, preview: 408, active: 284 };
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

// 只借用原窗口，系统重新布局和阶段切换不能改写首次进入前的窗口状态。
export function setGuidanceWindow(
  win: BrowserWindow,
  request: GuidanceWindowRequest,
  displays: Screen,
) {
  const existing = sessions.get(win);
  if (existing) return existing.id === request.id && existing.update(request.mode);
  if (request.mode === "restore" || win.isDestroyed()) return false;
  const normal = win.getNormalBounds();
  const anchor = win.getBounds();
  const workArea = (bounds: Rectangle) => displays.getDisplayMatching(bounds).workArea;
  const [minWidth = 0, minHeight = 0] = win.getMinimumSize();
  const full = win.isFullScreen(),
    maximized = win.isMaximized(),
    pinned = win.isAlwaysOnTop();
  const shareSpaces = process.platform === "darwin" && !win.isVisibleOnAllWorkspaces();
  const wc = win.webContents;
  let mode: Mode = request.mode;
  let transition = false;
  let compact = false;
  let positioning = false;

  const preventDrag = (event: Electron.Event) => event.preventDefault();
  const align = () => {
    // setBounds 本身也会同步触发 move / resize，避免重入或在还原时抢回窗口。
    if (compact && !positioning && mode !== "restore") update(mode);
  };
  const dispose = () => {
    sessions.delete(win);
    win.removeListener("closed", dispose);
    win.removeListener("leave-full-screen", resume);
    win.removeListener("unmaximize", resume);
    win.removeListener("will-move", preventDrag);
    win.removeListener("will-resize", preventDrag);
    win.removeListener("move", align);
    win.removeListener("resize", align);
    win.removeListener("restore", align);
    win.removeListener("always-on-top-changed", align);
    win.removeListener("enter-full-screen", align);
    displays.removeListener("display-metrics-changed", align);
    displays.removeListener("display-removed", align);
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
          if (shareSpaces) win.setVisibleOnAllWorkspaces(false, { skipTransformProcessType: true });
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
      // macOS 将铺满工作区的普通窗口也判为最大化，此时 unmaximize 不发事件。
      // 直接设定原生边界可退出 macOS 缩放；其余平台仍需先解除窗口管理器的最大化。
      if (process.platform !== "darwin" && win.isMaximized()) {
        transition = true;
        win.once("unmaximize", resume);
        win.unmaximize();
        return true;
      }
      positioning = true;
      const area = workArea(anchor);
      const zoom = Math.max(1, wc.getZoomFactor());
      const width = Math.round(424 * zoom),
        height = Math.round(heights[mode] * zoom);
      const x = area.x + area.width - width - 18;
      const y = area.y + 18;
      if (!compact) {
        compact = true;
        win.setMinimumSize(320, 156);
        if (shareSpaces)
          win.setVisibleOnAllWorkspaces(true, {
            visibleOnFullScreen: true,
            skipTransformProcessType: true,
          });
        win.on("will-move", preventDrag);
        win.on("will-resize", preventDrag);
        win.on("move", align);
        win.on("resize", align);
        win.on("restore", align);
        win.on("always-on-top-changed", align);
        win.on("enter-full-screen", align);
        displays.on("display-metrics-changed", align);
        displays.on("display-removed", align);
      }
      if (!win.isAlwaysOnTop()) win.setAlwaysOnTop(true, "floating");
      const target = place({ width, height, x, y }, area);
      const current = win.getBounds();
      if (
        current.x !== target.x ||
        current.y !== target.y ||
        current.width !== target.width ||
        current.height !== target.height
      )
        win.setBounds(target);
      return true;
    } catch {
      transition = false;
      restore();
      return false;
    } finally {
      positioning = false;
    }
  };
  sessions.set(win, { id: request.id, update });
  win.once("closed", dispose);
  wc.once("render-process-gone", restore);
  wc.on("did-start-navigation", navigate);
  return update(request.mode);
}
