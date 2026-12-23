import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import type { ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";
import { isZenMuxInstantQuotaError } from "@/lib/providerBusinessError.js";
import { conversationLiveActivity } from "../conversationLiveActivity.js";
import type { AssistantWorkRow } from "../conversationTurnFlowItems.js";
import {
  CUA_TOOL_SUMMARY_IDS,
  readCuaToolName,
} from "@/ToolCallBlocks/renderers/cuaSummaryMessages.js";
import { CircleCheck, CircleAlert, Activity } from "lucide-react";

export function LiveTaskActivity({
  snapshot,
  command,
}: {
  snapshot: ConversationSnapshot | null;
  command: string;
}) {
  const { intl } = useZCodeIntl();
  if (!snapshot || !command) return null;
  const rows = snapshot.rows.window;
  const head = rows.findLast((r) => r.kind === "turnHeader" && r.sourceCommandId === command);
  if (head?.kind !== "turnHeader") return null;
  const work = rows.filter(
    (r): r is AssistantWorkRow =>
      r.turnId === head.turnId && r.kind !== "turnHeader" && r.kind !== "userInput",
  );
  const running = head.state === "running";
  const error = snapshot.control.lastError;
  // CLI 在同一失败事件写入 endedAt 和 lastError.at。其他回合的错误不能归到这条指令。
  const instantQuota =
    head.state === "failed" &&
    error &&
    head.endedAt === error.at &&
    isZenMuxInstantQuotaError(error);
  const activity = conversationLiveActivity(work, running ? snapshot.control : undefined);
  const action = readCuaToolName(activity.tool);
  const msg = running
    ? intl.formatMessage(
        { id: "chat.activity." + activity.phase },
        {
          tool: action
            ? intl.formatMessage({
                id: CUA_TOOL_SUMMARY_IDS[action] ?? "chat.toolCall.cua.default",
              })
            : activity.tool,
          attempt: activity.attempt,
          reason: intl.formatMessage({ id: activity.retryReasonMessageId }),
        },
      )
    : intl.formatMessage({ id: "chat.live.turn." + head.state });
  const last = work.findLast((r) => r.kind === "assistantText");
  const Icon = running ? Activity : head.state === "completedSuccess" ? CircleCheck : CircleAlert;
  return (
    <div data-testid="live-activity" className="min-w-0 shrink-0 space-y-1">
      <div role="status" className="flex items-center gap-1.5 font-medium">
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate" title={msg}>
          {msg}
        </span>
        {activity.completed > 0 && (
          <span className="ml-auto shrink-0 text-foreground-subtle">
            {intl.formatMessage({ id: "chat.live.steps" }, { count: activity.completed })}
          </span>
        )}
      </div>
      {instantQuota && (
        <p role="status" className="break-words text-foreground-subtle">
          {intl.formatMessage({ id: "chat.error.zenMuxInstantQuota" })}
        </p>
      )}
      {running && last?.kind === "assistantText" && last.text.trim() && (
        <p className="line-clamp-2 break-words text-foreground-subtle">
          {last.text.trim().slice(-180)}
        </p>
      )}
    </div>
  );
}
