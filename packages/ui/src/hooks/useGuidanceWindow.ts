import { useLayoutEffect, useRef, useState } from "react";
import { useOptionalPlatform } from "./usePlatform.js";
import {
  supportsLocalMacCuaPermissionOnboarding,
  supportsLocalWindowsCuaEntry,
} from "@/lib/cuaPlatform.js";

export function useGuidanceWindow(
  available: boolean,
  running: boolean,
  active: boolean,
  reveal = 0,
) {
  const platform = useOptionalPlatform();
  const dialog = useRef<HTMLDialogElement>(null);
  const [id] = useState(() => crypto.randomUUID());
  const supported = available && !!platform?.setGuidanceWindow;
  const [small, setSmall] = useState(supported);
  const compact = supported && small;
  useLayoutEffect(() => {
    if (reveal) setSmall(true);
  }, [reveal]);
  // 监听失败、急停和正常停止都只回到准备状态。小窗生命周期由面板和显式展开操作决定。
  const mode = active ? "active" : running ? "preview" : "setup";
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || !available) return;
    if (compact) el.showModal();
    else el.show();
    return () => el.close();
  }, [compact, available]);
  useLayoutEffect(() => {
    if (reveal && compact) dialog.current?.querySelector<HTMLElement>("[data-sky-focus]")?.focus();
  }, [reveal, compact]);
  useLayoutEffect(() => {
    if (!compact) return;
    return () => {
      void platform?.setGuidanceWindow?.({ id, mode: "restore" }).catch(() => {});
    };
  }, [platform, compact, id]);
  useLayoutEffect(() => {
    if (!compact) return;
    let stale = false;
    void platform
      ?.setGuidanceWindow?.({ id, mode })
      .catch(() => false)
      .then((ok) => {
        if (!ok && !stale) setSmall(false);
      });
    return () => {
      stale = true;
    };
  }, [platform, compact, id, mode]);
  return {
    compact,
    dialog,
    supported,
    toggle: () => setSmall(!compact),
    mac: supportsLocalMacCuaPermissionOnboarding(platform),
    windows: supportsLocalWindowsCuaEntry(platform),
  };
}
