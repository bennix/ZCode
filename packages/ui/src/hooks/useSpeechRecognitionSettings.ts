import { useEffect, useState } from "react";
import type { FunAsrReply } from "@zcode/shared";
import { useOptionalPlatform } from "./usePlatform.js";
import { useSettings } from "./useSettingService.js";

export function useSpeechRecognitionSettings() {
  const platform = useOptionalPlatform();
  const { settings, update } = useSettings();
  const engine = settings?.speechRecognition ?? "funasr";
  const [state, setState] = useState<FunAsrReply["state"] | "checking">("checking");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  useEffect(() => {
    if (engine !== "funasr" || !platform?.funAsr) return;
    let stale = false;
    const invoke = platform.funAsr;
    setState("checking");
    void invoke({ op: "status" })
      .then(async (reply) => {
        if (stale) return;
        setState(reply.state);
        // 重新进入设置时接回主进程已有的安装请求，避免新增下载或轮询。
        if (reply.state === "installing") {
          const done = await invoke({ op: "install" });
          if (!stale) setState(done.state);
        }
      })
      .catch(() => {
        if (!stale) setState("failed");
      });
    return () => {
      stale = true;
    };
  }, [platform, engine]);
  async function choose(value: string) {
    if (saving || (value !== "funasr" && value !== "zenmux")) return;
    setSaveError(false);
    setSaving(true);
    try {
      await update({ speechRecognition: value });
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  }
  async function install() {
    if (!platform?.funAsr || state === "installing") return;
    setState("installing");
    try {
      setState((await platform.funAsr({ op: "install" })).state);
    } catch {
      setState("failed");
    }
  }
  return {
    engine,
    choose,
    state,
    install,
    saving: saving || !settings,
    saveError,
    available: !!platform?.funAsr,
    windows: typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent),
  };
}
