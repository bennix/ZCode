import { z } from "zod";

/** Composer 可以显式提交的 Agent mode；auto 是 Runtime 内部状态，不进入用户 Submission。 */
export const submissionModeSchema = z.enum(["build", "edit", "plan", "yolo"]);
export type SubmissionMode = z.infer<typeof submissionModeSchema>;

/** 语音只有显式执行模式可提交，不能替用户决定如何处理暂停队列。 */
export function supportsLiveSubmission(mode: SubmissionMode | undefined, planEnabled?: boolean) {
  return (mode === "build" || mode === "edit") && !planEnabled;
}

export function validLiveDelivery(input: {
  mode?: SubmissionMode;
  planEnabled?: boolean;
  liveTarget?: import("../zcode-protocol/index.js").ZCodeLiveTarget;
  requestedDelivery?: "guide" | "queue" | "startNow";
  heldQueueDisposition?: string;
  expectedHeldQueueItemIds?: readonly string[];
  attachments?: readonly unknown[];
}) {
  if (!input.liveTarget) return true;
  if (
    !supportsLiveSubmission(input.mode, input.planEnabled) ||
    input.heldQueueDisposition ||
    input.expectedHeldQueueItemIds
  )
    return false;
  return input.liveTarget.kind === "idle"
    ? input.requestedDelivery === undefined
    : input.requestedDelivery === "guide" && !input.attachments?.length;
}
