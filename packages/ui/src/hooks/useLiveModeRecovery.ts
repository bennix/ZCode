import { useLayoutEffect, useRef, useState } from "react";
import type { LiveContext } from "./liveSetup.js";
import type { useOptionalServices } from "./useServices.js";

export function useLiveModeRecovery(
  props: LiveContext,
  route: string | null,
  available: boolean,
  agent: NonNullable<ReturnType<typeof useOptionalServices>>["zcodeAgentService"] | undefined,
) {
  const { sessionId, workspacePath, workspaceIdentity, snapshot } = props;
  const eligible =
    available &&
    !!sessionId &&
    snapshot?.config?.mode === "yolo" &&
    snapshot.inputRouting.mode === "startNow" &&
    !snapshot.control.canStop &&
    !!route &&
    !!agent?.setMode;
  const [status, setStatus] = useState<"ready" | "pending" | "failed">("ready");
  const ticket = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    setStatus("ready");
    return () => {
      ticket.current = null;
    };
  }, [eligible, sessionId, workspaceIdentity, workspacePath, route]);
  if (!eligible || !agent || !sessionId) return undefined;
  // 草稿切换不会清除审批写入的任务级 YOLO。仅由明确点击触发，始终等待任务快照解除门禁。
  return {
    reason:
      status === "failed" ? "restoreFailed" : status === "pending" ? "restoring" : "restoreHint",
    label: "restoreBuild",
    run:
      status === "pending"
        ? undefined
        : async () => {
            if (ticket.current) return;
            const id = Symbol();
            ticket.current = id;
            setStatus("pending");
            if (props.submission?.mode === "yolo") props.onSwitchMode("build");
            try {
              await agent.setMode({ workspacePath, workspaceIdentity, sessionId, mode: "build" });
            } catch {
              if (ticket.current === id) {
                ticket.current = null;
                setStatus("failed");
              }
            }
          },
  };
}
