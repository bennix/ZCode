import {
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  powerMonitor,
  shell,
  systemPreferences,
  screen,
  type IpcMainInvokeEvent,
} from "electron";
import { isGuidanceWindow, setGuidanceWindow } from "./desktopGuidanceWindow.js";
import { prepareMacGuidanceAccess } from "./nativeCuaOnboarding.js";
import { openGuidanceSocket } from "./desktopGuidanceStream.js";
import {
  PlatformChannels,
  type GuidanceStreamRequest,
  type GuidanceWindowRequest,
} from "@zcode/shared";
import { isMainApplicationWindowWebContents } from "./resourceManagerWindow.js";

const accelerator = "Control+Shift+F12";

function allowed({ sender, senderFrame }: IpcMainInvokeEvent) {
  return (
    !sender.isDestroyed() &&
    senderFrame === sender.mainFrame &&
    isMainApplicationWindowWebContents(sender.id) &&
    BrowserWindow.fromWebContents(sender)?.isFocused()
  );
}

export function registerGuidanceIpc() {
  ipcMain.handle(PlatformChannels.GuidanceWindowMode, (event, request: GuidanceWindowRequest) => {
    const { sender, senderFrame } = event;
    if (
      sender.isDestroyed() ||
      senderFrame !== sender.mainFrame ||
      !isMainApplicationWindowWebContents(sender.id) ||
      typeof request?.id !== "string" ||
      !/^[-a-f0-9]{36}$/u.test(request.id) ||
      !["setup", "preview", "active", "restore"].includes(request.mode)
    )
      return false;
    const win = BrowserWindow.fromWebContents(sender);
    // 原窗口可见时 Web 内容已可点击，但 macOS 的窗口焦点可能尚未同步。只调整自身尺寸不涉及媒体权限。
    if (!win || (!isGuidanceWindow(win) && !win.isVisible())) return false;
    return setGuidanceWindow(win, request, screen);
  });
  ipcMain.handle(PlatformChannels.GuidanceWindows, async (event) => {
    if (!allowed(event)) return [];
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false,
    });
    if (!allowed(event)) return [];
    const own = new Set(
      BrowserWindow.getAllWindows().map((w) => w.getMediaSourceId().split(":")[1]),
    );
    return sources
      .filter(
        (s) => /^window:\d+:\d+$/u.test(s.id) && !own.has(s.id.split(":")[1]) && s.name.trim(),
      )
      .map(({ id, name }) => ({ id, name: name.trim().slice(0, 180) }));
  });
  let lease:
    | {
        senderId: number;
        id: string;
        release: () => void;
        stream?: ReturnType<typeof openGuidanceSocket>;
        stopped?: boolean;
      }
    | undefined;
  ipcMain.handle(PlatformChannels.GuidanceAccess, (event, request: unknown) => {
    if (!request || typeof request !== "object" || !("action" in request)) return "unavailable";
    const { action } = request;
    if (action === "control") {
      // 语音执行允许用户正在另一应用内工作。只有持有本次急停租约的主帧能请求引导。
      if (
        !lease ||
        lease.stopped ||
        !("id" in request) ||
        request.id !== lease.id ||
        lease.senderId !== event.sender.id ||
        event.sender.isDestroyed() ||
        event.senderFrame !== event.sender.mainFrame ||
        !isMainApplicationWindowWebContents(event.sender.id)
      )
        return "unavailable";
    } else if ((action !== "screen" && action !== "microphone") || !allowed(event)) {
      return "unavailable";
    }
    return process.platform === "darwin"
      ? prepareMacGuidanceAccess(action, { systemPreferences, shell })
      : null;
  });
  ipcMain.handle(PlatformChannels.GuidanceStreamOpen, (event, request: GuidanceStreamRequest) => {
    if (
      !allowed(event) ||
      !lease ||
      lease.stopped ||
      lease.stream !== undefined ||
      lease.id !== request?.id ||
      lease.senderId !== event.sender.id
    )
      return false;
    const owner = lease;
    const { sender } = event;
    owner.stream = openGuidanceSocket(request, (data) => {
      if (lease === owner && !sender.isDestroyed())
        sender.send(PlatformChannels.GuidanceStreamEvent, data);
    });
    return !!owner.stream;
  });
  ipcMain.on(PlatformChannels.GuidanceStreamSend, (event, packet: { id: string; data: string }) => {
    if (
      !lease ||
      lease.stopped ||
      lease.senderId !== event.sender.id ||
      event.senderFrame !== event.sender.mainFrame ||
      lease.id !== packet?.id
    )
      return;
    lease.stream?.send(packet.data);
  });
  ipcMain.handle(PlatformChannels.GuidanceClaim, (event, id: unknown) => {
    if (!allowed(event) || lease || typeof id !== "string" || !/^[-a-f0-9]{36}$/u.test(id))
      return false;
    const { sender } = event;
    const owner = BrowserWindow.fromWebContents(sender);
    if (!owner) return false;
    const navigate = (event: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (event.isMainFrame && !event.isSameDocument) release();
    };
    const interrupt = () => {
      if (lease?.release !== release) return;
      lease.stopped = true;
      lease.stream?.close();
      if (sender.isDestroyed()) release();
      else sender.send(PlatformChannels.GuidanceStop, id);
    };
    const release = () => {
      if (lease?.release !== release) return;
      lease.stream?.close();
      lease = undefined;
      sender.removeListener("destroyed", release);
      sender.removeListener("render-process-gone", release);
      sender.removeListener("did-start-navigation", navigate);
      owner.removeListener("minimize", interrupt);
      owner.removeListener("hide", interrupt);
      powerMonitor.removeListener("lock-screen", interrupt);
      powerMonitor.removeListener("suspend", interrupt);
      globalShortcut.unregister(accelerator);
    };
    if (!globalShortcut.register(accelerator, interrupt)) return false;
    lease = { id, senderId: sender.id, release };
    sender.once("destroyed", release);
    sender.once("render-process-gone", release);
    sender.on("did-start-navigation", navigate);
    owner.on("minimize", interrupt);
    owner.on("hide", interrupt);
    powerMonitor.on("lock-screen", interrupt);
    powerMonitor.on("suspend", interrupt);
    return true;
  });
  ipcMain.on(PlatformChannels.GuidanceRelease, (event, id: unknown) => {
    if (
      lease &&
      lease.senderId === event.sender.id &&
      event.senderFrame === event.sender.mainFrame &&
      lease.id === id
    )
      lease.release();
  });
}
