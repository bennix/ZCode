import { randomUUID } from "node:crypto";
import type {
  CuaAccessibilitySettingsResult,
  GuidanceAccessAction,
  GuidanceAccessResult,
} from "@zcode/shared";

const privacyPanes = {
  accessibility: "Privacy_Accessibility",
  screen: "Privacy_ScreenCapture",
  microphone: "Privacy_Microphone",
} as const;
const privacyUrl = (permission: keyof typeof privacyPanes) =>
  `x-apple.systempreferences:com.apple.preference.security?${privacyPanes[permission]}`;

type PrivacyHost = {
  systemPreferences: Pick<
    Electron.SystemPreferences,
    "isTrustedAccessibilityClient" | "getMediaAccessStatus"
  >;
  shell: Pick<Electron.Shell, "openExternal">;
};

// 嵌入式电脑工具通过 Node REPL 回报权限，未必产生旧 request_access 事件。
// 只检查宿主当前的 TCC 状态，不解析工具文本，不把打开设置当作已授权。
export async function prepareMacGuidanceAccess(
  action: GuidanceAccessAction,
  { systemPreferences, shell }: PrivacyHost,
): Promise<GuidanceAccessResult> {
  try {
    let missing: keyof typeof privacyPanes;
    if (action === "microphone") {
      // 首次申请仍由正常的 getUserMedia 系统提示负责。无设备、忙碌等错误不打开设置。
      if (systemPreferences.getMediaAccessStatus("microphone") !== "denied") return null;
      missing = "microphone";
    } else if (action === "control" && !systemPreferences.isTrustedAccessibilityClient(false)) {
      // macOS 需要宿主发起请求，才会将当前签名的应用加入辅助功能列表。
      systemPreferences.isTrustedAccessibilityClient(true);
      missing = "accessibility";
    } else {
      const status = systemPreferences.getMediaAccessStatus("screen");
      if (status !== "denied" && status !== "not-determined") return null;
      missing = "screen";
    }
    await shell.openExternal(privacyUrl(missing));
    return missing;
  } catch {
    return "unavailable";
  }
}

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
        ? "screen"
        : "accessibility";
    await shell.openExternal(privacyUrl(pane));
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
