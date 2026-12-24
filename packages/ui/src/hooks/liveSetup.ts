import { supportsLiveSubmission, type ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";
import type { SpeechRecognitionEngine } from "@/lib/funAsr.js";
import type {
  ConversationComposerSendOptions,
  ConversationComposerSendResult,
} from "@/v4/ConversationComposer.js";
import type { ComposerSubmissionConfig } from "@/v4/composer/composerSubmissionConfig.js";
import type { AttachmentPutFn } from "@/v4/composer/attachmentUpload.js";

export interface LiveContext {
  workspacePath: string;
  workspaceIdentity?: string;
  remoteSessionId?: string;
  sessionId: string | null;
  speechRecognition: SpeechRecognitionEngine;
  onCreateTask?: (text?: string) => void;
  onSwitchMode: (mode: "plan-off" | "build") => void;
  snapshot: ConversationSnapshot | null;
  submission: ComposerSubmissionConfig | null;
  canSubmit: boolean;
  onStop: () => void;
  onSendText: (
    text: string,
    options: ConversationComposerSendOptions,
  ) => Promise<ConversationComposerSendResult | void>;
  attachmentPut: AttachmentPutFn;
}

// 旧提示把模型、权限和路由混在一起，已有模型时也会要求重新选模型。
// 按实际门禁给出下一步；切换模式只改当前草稿，仍需另点开始。
export function liveSetup(
  props: LiveContext,
  plugin: boolean,
  enablePlugin: (() => Promise<void>) | undefined,
  route: string | null,
  recovery?: { reason: string; label: string; run?: () => Promise<void> },
) {
  const { submission } = props;
  if (!submission) return { reason: "selectModel" };
  if (recovery && !submission.planEnabled && submission.mode !== "plan") return recovery;
  if (!supportsLiveSubmission(submission.mode, submission.planEnabled)) {
    if (submission.planEnabled || submission.mode === "plan")
      return {
        reason: "planBlocked",
        label: "exitPlan",
        run: () => props.onSwitchMode("plan-off"),
      };
    return { reason: "yoloBlocked", label: "switchBuild", run: () => props.onSwitchMode("build") };
  }
  if (!props.sessionId) return { reason: "session", label: "create", run: props.onCreateTask };
  if (props.snapshot?.config?.mode === "yolo") return { reason: "taskYolo" };
  if (!plugin) return { reason: "plugin", label: "enable", run: enablePlugin };
  if (!props.canSubmit || !route) return { reason: "taskWaiting" };
  return null;
}
