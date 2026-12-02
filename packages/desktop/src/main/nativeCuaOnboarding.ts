import { randomUUID } from "node:crypto";
import type { CuaAccessibilitySettingsResult } from "@zcode/shared";

export async function launchNativeMacCuaOnboarding(
  options: {
    pluginRoot: string;
    arch?: string;
    initialPermission?: "accessibility" | "screenRecording";
    signal?: AbortSignal;
  },
  loadElectron = () => import("electron"),
): Promise<CuaAccessibilitySettingsResult> {
  try {
    if (options.signal?.aborted) return { success: false, canceled: true };
    const { systemPreferences, shell } = await loadElectron();
    if (options.signal?.aborted) return { success: false, canceled: true };
    // Cua embedded 模式的 TCC 所有者是 ZenCode；必须由宿主请求，不能启动独立 Driver.app。
    const accessibility = systemPreferences.isTrustedAccessibilityClient(
      options.initialPermission !== "screenRecording",
    );
    const pane =
      options.initialPermission === "screenRecording" ||
      (options.initialPermission === undefined && accessibility)
        ? "Privacy_ScreenCapture"
        : "Privacy_Accessibility";
    await shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?${pane}`);
    return {
      success: true,
      sessionId: randomUUID(),
      returnedFromSettings: false,
      restartHelperAfterReturn: false,
    };
  } catch (error) {
    if (options.signal?.aborted) return { success: false, canceled: true };
    return {
      success: false,
      error: `ZenCode permission settings failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
