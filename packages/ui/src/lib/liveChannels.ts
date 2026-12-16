import type { ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";

type Provider = {
  enabled: boolean;
  providerId: string;
  templateId?: string | null;
  effectiveConfig: { api?: { baseUrl?: string | null } | null };
};
export function liveChannels(providers: readonly Provider[], selected?: string) {
  // 模型名可能带 openai/ 或 google/ 前缀，不能据此把 ZenMux 任务切到直连供应商。
  const current = providers.find((p) => p.providerId === selected);
  const active = providers.filter((p) => p.enabled);
  const origins = active.map((p) => p.effectiveConfig.api?.baseUrl ?? "");
  const options: ("gemini" | "openai")[] = [];
  if (
    selected === "zenmux" ||
    current?.templateId === "zenmux" ||
    /^https:\/\/zenmux\.ai(?:\/|$)/u.test(current?.effectiveConfig.api?.baseUrl ?? "")
  )
    return options;
  if (origins.some((url) => /^https:\/\/generativelanguage\.googleapis\.com(?:\/|$)/u.test(url)))
    options.push("gemini");
  if (origins.some((url) => /^https:\/\/api\.openai\.com(?:\/|$)/u.test(url)))
    options.push("openai");
  return options;
}

export function completedReply(rows: ConversationSnapshot["rows"]["window"], commandId: string) {
  if (!commandId) return "";
  const head = rows.findLast(
    (row) =>
      row.kind === "turnHeader" &&
      row.sourceCommandId === commandId &&
      row.state === "completedSuccess",
  );
  if (!head) return "";
  const last = rows.findLast((row) => row.turnId === head.turnId && row.kind === "assistantText");
  return last?.kind === "assistantText" && last.state === "complete"
    ? last.text.trim().slice(0, 1200)
    : "";
}
