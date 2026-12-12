// 旧提示要求复述整段历史并另写分析，长任务会为最终丢弃的内容等待数分钟。
const BASE_COMPACT_PROMPT = `Write a concise handoff for the next turn in the user's language.
Return one <summary>...</summary> block of plain text only. Do not call tools.
Aim for 400–800 tokens, using more only for essential constraints.
Keep the current goal, outstanding user requests, permissions and constraints.
Record decisions, completed work, relevant file paths, active jobs, verification
results, unresolved errors, failed approaches to avoid and the next concrete step.
Distinguish observed results from plans. Preserve exact identifiers needed to resume.
Merge previous summaries, removing obsolete details. Omit internal deliberation,
verbatim logs, repeated messages, secrets and long code listings.`;

export function buildCompactPrompt(customInstructions: string | undefined): string {
  const instructions = customInstructions?.trim();
  return instructions
    ? `${BASE_COMPACT_PROMPT}\n\nAdditional Instructions:\n${instructions}`
    : BASE_COMPACT_PROMPT;
}

export function formatCompactSummary(text: string | undefined): string {
  let formatted = text?.trim() ?? "";
  if (!formatted) return "";

  formatted = formatted.replace(/<analysis>[\s\S]*?<\/analysis>/, "");
  const summaryMatch = formatted.match(/<summary>([\s\S]*?)<\/summary>/);
  if (summaryMatch) {
    const summary = summaryMatch[1] || "";
    formatted = formatted.replace(/<summary>[\s\S]*?<\/summary>/, `Summary:\n${summary.trim()}`);
  }

  return formatted.replace(/\n\n+/g, "\n\n").trim();
}

export function buildCompactSummaryMessage(
  summary: string,
  options: {
    recentMessagesPreserved?: boolean;
    replStateCleared?: boolean;
    suppressFollowup?: boolean;
    transcriptPath?: string;
  } = {},
): string {
  let message = `This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.

${formatCompactSummary(summary)}`;

  if (options.transcriptPath) {
    message += `\n\nIf you need specific details from before compaction (like exact code snippets, error messages, or content you generated), read the full transcript at: ${options.transcriptPath}`;
  }

  if (options.recentMessagesPreserved) {
    message += "\n\nRecent messages are preserved verbatim.";
  }

  if (options.replStateCleared) {
    message +=
      "\n\nYour REPL VM state has been cleared as part of this compaction. Variables defined in REPL calls before this point are no longer accessible — redefine any you still need.";
  }

  if (options.suppressFollowup) {
    message +=
      '\nContinue the conversation from where it left off without asking the user any further questions. Resume directly — do not acknowledge the summary, do not recap what was happening, do not preface with "I\'ll continue" or similar. Pick up the last task as if the break never happened.';
  }

  return message;
}
