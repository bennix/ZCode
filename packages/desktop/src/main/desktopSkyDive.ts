import { access, constants } from "node:fs/promises";
import { resolve } from "node:path";
import { prepareSkyfallModels } from "./skyfallModels.js";
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  nativeImage,
  shell,
  Tray,
  type IpcMainEvent,
  type WebFrameMain,
} from "electron";
import { PlatformChannels } from "@zcode/shared";
import { isMainApplicationWindowWebContents } from "./resourceManagerWindow.js";

const accelerator = "Command+Shift+Space";

export function installSkyDive(
  ensureWindow: () => Promise<void>,
  logger: { warn: (message: string) => void },
) {
  const ready = new WeakSet<WebFrameMain>();
  const pending = new WeakSet<BrowserWindow>();
  let recent: BrowserWindow | undefined;
  let disposed = false;
  const main = (win: BrowserWindow) =>
    !win.isDestroyed() &&
    !win.webContents.isDestroyed() &&
    !win.webContents.isCrashed() &&
    isMainApplicationWindowWebContents(win.webContents.id);
  const focused = (_event: Electron.Event, win: BrowserWindow) => {
    if (main(win)) recent = win;
  };
  const target = () => {
    const windows = BrowserWindow.getAllWindows().filter(main);
    return (
      windows.find((w) => w.isFocused()) ??
      (recent && windows.includes(recent) ? recent : windows[0])
    );
  };
  const onReady = ({ sender, senderFrame }: IpcMainEvent) => {
    if (
      disposed ||
      !senderFrame ||
      sender.isDestroyed() ||
      senderFrame !== sender.mainFrame ||
      !isMainApplicationWindowWebContents(sender.id)
    )
      return;
    ready.add(senderFrame);
    const win = BrowserWindow.getAllWindows().find((w) => main(w) && w.webContents === sender);
    if (win && pending.delete(win) && target() === win) sender.send(PlatformChannels.SkyDiveOpen);
  };
  const open = async () => {
    try {
      let win = target();
      if (!win) {
        await ensureWindow();
        win = target();
      }
      if (!win || disposed) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      recent = win;
      // 窗口创建完成时 React 可能尚未订阅。只合并唤起意图，不缓存业务指令。
      if (ready.has(win.webContents.mainFrame)) win.webContents.send(PlatformChannels.SkyDiveOpen);
      else pending.add(win);
    } catch {
      logger.warn("[skydive] Unable to reveal the main window");
    }
  };
  app.on("browser-window-focus", focused);
  ipcMain.handle(
    PlatformChannels.BuiltinSkyfall,
    async ({ sender, senderFrame }, action: unknown) => {
      if (
        disposed ||
        sender.isDestroyed() ||
        !senderFrame ||
        senderFrame !== sender.mainFrame ||
        !isMainApplicationWindowWebContents(sender.id) ||
        process.arch !== "arm64" ||
        !(Number.parseInt(process.getSystemVersion(), 10) >= 27) ||
        (action !== "check" && action !== "open")
      )
        return null;
      const bundle = app.isPackaged
        ? resolve(process.resourcesPath, "../Helpers/Skyfall.app")
        : resolve(app.getAppPath(), "../../.zcode-runtime/skyfall/Skyfall.app");
      const command = resolve(bundle, "Contents/MacOS/Skyfall");
      try {
        await access(command, constants.X_OK);
        if (action === "open") {
          const models = app.isPackaged
            ? resolve(process.resourcesPath, "skyfall-models")
            : resolve(app.getAppPath(), "../../.zcode-runtime/skyfall/voice-stage");
          await prepareSkyfallModels(models, resolve(app.getPath("appData"), "Skyfall/models"));
          if (
            disposed ||
            sender.isDestroyed() ||
            senderFrame !== sender.mainFrame ||
            (await shell.openPath(bundle))
          )
            return null;
        }
        return command;
      } catch {
        return null;
      }
    },
  );
  ipcMain.on(PlatformChannels.SkyDiveReady, onReady);
  let registered = false;
  try {
    registered = globalShortcut.register(accelerator, open);
  } catch {
    // 系统拒绝注册不应阻断主窗口初始化。
  }
  if (!registered) logger.warn("[skydive] Global shortcut unavailable");
  let tray: Tray | undefined;
  try {
    tray = new Tray(nativeImage.createEmpty());
    tray.setTitle("SkyDive");
    tray.setToolTip(registered ? "SkyDive   ⌘⇧Space" : "SkyDive");
    tray.on("click", open);
  } catch {
    logger.warn("[skydive] Menu bar item unavailable");
  }
  app.once("will-quit", () => {
    disposed = true;
    app.removeListener("browser-window-focus", focused);
    ipcMain.removeHandler(PlatformChannels.BuiltinSkyfall);
    ipcMain.removeListener(PlatformChannels.SkyDiveReady, onReady);
    if (registered) globalShortcut.unregister(accelerator);
    tray?.destroy();
  });
  return tray;
}
