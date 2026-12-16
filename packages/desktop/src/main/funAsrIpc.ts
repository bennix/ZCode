import { app, BrowserWindow, ipcMain, type WebContents } from "electron";
import { PlatformChannels, type FunAsrReply } from "@zcode/shared";
import { isMainApplicationWindowWebContents } from "./resourceManagerWindow.js";
import { createFunAsrWorker, funAsrRoot, validFunAsrRequest } from "./funAsrRuntime.js";
import { bundledFunAsrStatus, funAsrStatus, installFunAsr } from "./funAsrInstall.js";

interface Owner {
  id: string;
  worker?: ReturnType<typeof createFunAsrWorker>;
  release: () => void;
}

export function registerFunAsrIpc() {
  const owners = new Map<WebContents, Owner>();
  const bundled = process.platform === "win32" && app.isPackaged;
  const root = funAsrRoot(bundled ? process.resourcesPath : undefined);
  const failed: FunAsrReply = { state: "failed" };
  ipcMain.handle(
    PlatformChannels.FunAsr,
    async ({ sender, senderFrame }, request: unknown): Promise<FunAsrReply> => {
      if (
        sender.isDestroyed() ||
        senderFrame !== sender.mainFrame ||
        !isMainApplicationWindowWebContents(sender.id) ||
        !validFunAsrRequest(request)
      )
        return failed;
      if (bundled && (request.op === "status" || request.op === "install"))
        return bundledFunAsrStatus(root);
      if (request.op === "status") return funAsrStatus(root);
      if (request.op === "install" || request.op === "start") {
        if (!BrowserWindow.fromWebContents(sender)?.isFocused()) return failed;
        if (request.op === "install") return owners.size ? { state: "busy" } : installFunAsr(root);
      }
      const current = owners.get(sender);
      if (request.op !== "start") {
        if (!current || !("id" in request) || current.id !== request.id) return failed;
        if (request.op === "stop") {
          current.release();
          return { state: "ready" };
        }
        if (request.op !== "chunk" || !current.worker) return failed;
        return current.worker.chunk(request.pcm, request.final);
      }
      if (current) return { state: "busy" };
      // 在检查模型之前就占用本窗口的租约。取消可能早于模型载入，迟到的启动请求不能留下后台进程。
      const navigate = (event: { isMainFrame: boolean; isSameDocument: boolean }) => {
        if (event.isMainFrame && !event.isSameDocument) owner.release();
      };
      const owner: Owner = {
        id: request.id,
        release: () => {
          if (owners.get(sender) !== owner) return;
          owners.delete(sender);
          sender.removeListener("did-start-navigation", navigate);
          sender.removeListener("render-process-gone", owner.release);
          sender.removeListener("destroyed", owner.release);
          owner.worker?.stop();
        },
      };
      owners.set(sender, owner);
      sender.on("did-start-navigation", navigate);
      sender.once("render-process-gone", owner.release);
      sender.once("destroyed", owner.release);
      try {
        const status = bundled ? await bundledFunAsrStatus(root) : await funAsrStatus(root);
        if (owners.get(sender) !== owner) return failed;
        if (status.state !== "ready" && status.state !== "bundleReady") {
          owner.release();
          return status;
        }
        owner.worker = createFunAsrWorker(root, owner.release);
        return await owner.worker.ready;
      } catch {
        owner.release();
        return failed;
      }
    },
  );
}
