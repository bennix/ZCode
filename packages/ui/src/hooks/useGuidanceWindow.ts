import { useLayoutEffect, useRef, useState } from "react";
import { useOptionalPlatform } from "./usePlatform.js";
import {
  supportsLocalMacCuaPermissionOnboarding,
  supportsLocalWindowsCuaEntry,
} from "@/lib/cuaPlatform.js";

export function useGuidanceWindow(available: boolean, running: boolean, active: boolean) {
  const platform = useOptionalPlatform();
  const dialog = useRef<HTMLDialogElement>(null);
  const [id] = useState(() => crypto.randomUUID());
  const supported = available && !!platform?.setGuidanceWindow;
  const [small, setSmall] = useState(supported);
  const compact = supported && small;
  const last = useRef(running);
  const mode = active ? "active" : running ? "preview" : "setup";
  useLayoutEffect(() => {
    if (last.current && !running) setSmall(false);
    last.current = running;
  }, [running]);
  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el || !available) return;
    if (compact) el.showModal();
    else el.show();
    return () => el.close();
  }, [compact, available]);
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
