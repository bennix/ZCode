import {
  IMAGE_BATCH_EXHAUSTED,
  IMAGE_BATCH_SPLIT,
  rememberedImageBatch,
} from "../helpers/image-batch-memory.js";
import { IMAGE_BATCH_SIZE, projectImageBatches } from "../helpers/image-batches.js";
import { auxiliaryModelOptions } from "../../model/auxiliary-model-options.js";
import { recordModelUsageFact } from "./usage-observability.js";
import {
  createChildTraceContext,
  runWithModelInvocationContext,
  traceContextToLogContext,
} from "../deps.js";
import type { ModelInputMessage } from "../deps.js";
import type { AgentRuntimeInternal } from "../internal.js";
import type { RunModelTextRequestOptions } from "../types.js";
import { projectMessagesForMediaBudget } from "../helpers/media-budget.js";
import { createModelStreamingEventQueue } from "./model-streaming-event-queue.js";
import { resolveModelRequestSessionTypeFromTaskType } from "./model-request-session-type.js";
import { createRefreshRuntimeHeadersBeforeModelAttempt } from "./model-runtime-headers.js";
import { isOutputTokenLimitFinishReason } from "./turn-output-token-continuation.js";
const SINGLE_IMAGE_OUTPUT_TOKENS = 8_000;
const EXPANDED_IMAGE_OUTPUT_TOKENS = 16_000;

export class ImageBatchTruncated extends Error {}

function splitImageContent(content: ModelInputMessage["content"]): ModelInputMessage["content"][] {
  if (!Array.isArray(content)) return [content];
  const imageIndexes = content.flatMap((block, index) => (block.type === "image" ? [index] : []));
  if (imageIndexes.length !== 2) return [content];
  const prefix = content.slice(0, imageIndexes[0]! - 1);
  return imageIndexes.map((index) => [...prefix, content[index - 1]!, content[index]!]);
}

export async function analyzeImageBatchWithFallback(
  content: ModelInputMessage["content"],
  run: (
    content: ModelInputMessage["content"],
    expanded: boolean,
    single: boolean,
  ) => Promise<string>,
  remembered: (
    content: ModelInputMessage["content"],
    suffix: string,
    execute: () => Promise<string>,
  ) => Promise<string>,
  signal?: AbortSignal,
  canExpand = true,
): Promise<string> {
  signal?.throwIfAborted();
  const singles = splitImageContent(content);
  const trySingle = async (single: ModelInputMessage["content"]) => {
    try {
      return await run(single, false, true);
    } catch (error) {
      if (!(error instanceof ImageBatchTruncated)) throw error;
      if (canExpand) {
        signal?.throwIfAborted();
        try {
          return await run(single, true, true);
        } catch (expandedError) {
          if (!(expandedError instanceof ImageBatchTruncated)) throw expandedError;
        }
      }
      // 修复：保留耗尽状态，用户直接继续时不重复发送相同图片。
      return IMAGE_BATCH_EXHAUSTED;
    }
  };
  const readSingle = async (
    single: ModelInputMessage["content"],
    suffix: string,
    label: string,
  ) => {
    const summary = await remembered(single, suffix, () => trySingle(single));
    if (summary === IMAGE_BATCH_EXHAUSTED) {
      throw new Error(
        `${label}图片分析仍被截断（达到生成上限）。请缩小分析范围或改用其他视觉模型。`,
      );
    }
    return summary;
  };
  if (singles.length === 1) {
    return readSingle(content, "pair", "单张");
  }
  const pair = await remembered(content, "pair", async () => {
    try {
      return await run(content, false, false);
    } catch (error) {
      if (!(error instanceof ImageBatchTruncated)) throw error;
      // 修复：先保存拆分决定，恢复时直接处理缺失的单图，避免再次消耗失败批次的额度。
      return IMAGE_BATCH_SPLIT;
    }
  });
  if (pair !== IMAGE_BATCH_SPLIT) return pair;
  const results: string[] = [];
  for (const [index, single] of singles.entries()) {
    signal?.throwIfAborted();
    results.push(await readSingle(single, `single-${index}`, `第 ${index + 1} 张`));
  }
  return results.join("\n\n");
}
export async function prepareImageBatchMessages(
  this: AgentRuntimeInternal,
  messages: ModelInputMessage[],
  options: RunModelTextRequestOptions,
): Promise<ModelInputMessage[]> {
  const model = options.model;
  const auxiliary = auxiliaryModelOptions(model);
  const max = model.optionSpecs.maxOutputTokens.max;
  return await projectImageBatches(
    messages,
    async (content, batch, total) => {
      let announced = false;
      const run = async (
        batchContent: ModelInputMessage["content"],
        expanded: boolean,
        single: boolean,
      ): Promise<string> => {
        if (!announced) {
          announced = true;
          const progress = createModelStreamingEventQueue({
            events: options.events,
            runtime: this,
            traceContext: options.traceContext,
          });
          progress.enqueue({
            assistantMessageId: options.assistantMessageId,
            kind: "text_delta",
            delta: `正在分析图片：第 ${batch}/${total} 批（每批最多 ${IMAGE_BATCH_SIZE} 张）。\n`,
            done: false,
          });
          await progress.drain();
        }
        const maxOutputTokens = single
          ? Math.min(max, expanded ? EXPANDED_IMAGE_OUTPUT_TOKENS : SINGLE_IMAGE_OUTPUT_TOKENS)
          : auxiliary.maxOutputTokens;
        const batchModel = model.bind({ ...auxiliary, maxOutputTokens });
        const traceContext = createChildTraceContext(options.traceContext, {
          attributes: { querySource: "image_batch", batch },
        });
        const startedAt = Date.now();
        const batchMessages = projectMessagesForMediaBudget(
          [{ role: "user", content: batchContent }],
          { latestRealUserMessageIndex: 0 },
        ).messages;
        const events: typeof options.events = [];
        let result: Awaited<ReturnType<typeof batchModel.generateText>> | undefined;
        try {
          result = await runWithModelInvocationContext(
            {
              traceContext,
              metadata: traceContextToLogContext(traceContext),
              modelRequestSessionType: resolveModelRequestSessionTypeFromTaskType(
                this.config.taskType,
              ),
              modelCall: { operation: "workspace_generate_text" },
              statusSink: this.createModelStatusSink(traceContext, events),
              refreshRuntimeHeadersBeforeAttempt: createRefreshRuntimeHeadersBeforeModelAttempt(
                this,
                { abortSignal: options.abortSignal, model: batchModel, traceContext },
              ),
            },
            () =>
              batchModel.generateText({
                messages: batchMessages,
                abortSignal: options.abortSignal,
              }),
          );
          // 修复：截断的文字是不完整结果，不能写入完成缓存或交给最终综合。
          if (isOutputTokenLimitFinishReason(result.finishReason, undefined))
            throw new ImageBatchTruncated(`第 ${batch}/${total} 批图片分析被截断`);
          await recordModelUsageFact(this, {
            events,
            model: batchModel,
            networkEventStartIndex: 0,
            querySource: "image_batch",
            result,
            startedAt,
            status: "completed",
            traceContext,
          });
          return result.text;
        } catch (error) {
          await recordModelUsageFact(this, {
            events,
            model: batchModel,
            networkEventStartIndex: 0,
            querySource: "image_batch",
            error,
            result,
            startedAt,
            status: "error",
            traceContext,
          });
          throw error;
        }
      };
      const remembered = async (
        batchContent: ModelInputMessage["content"],
        suffix: string,
        execute: () => Promise<string>,
      ): Promise<string> => {
        if (!this.sessionPersisted || !this.sessionStore) return execute();
        return rememberedImageBatch({
          store: this.sessionStore,
          sessionId: this.sessionId,
          batch,
          total,
          fingerprintInput: {
            version: 2,
            provider: model.providerId,
            model: model.modelId,
            options: auxiliary,
            content: batchContent,
            suffix,
          },
          run: execute,
          onRestored: async () => {
            const progress = createModelStreamingEventQueue({
              events: options.events,
              runtime: this,
              traceContext: options.traceContext,
            });
            progress.enqueue({
              assistantMessageId: options.assistantMessageId,
              kind: "text_delta",
              delta: `已恢复第 ${batch}/${total} 批图片的分析结果，无需重复处理。\n`,
              done: false,
            });
            await progress.drain();
          },
        });
      };
      return analyzeImageBatchWithFallback(
        content,
        run,
        remembered,
        options.abortSignal,
        max > SINGLE_IMAGE_OUTPUT_TOKENS,
      );
    },
    options.abortSignal,
  );
}
