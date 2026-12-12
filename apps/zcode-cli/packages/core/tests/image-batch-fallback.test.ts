import assert from "node:assert/strict";
import { test } from "node:test";
import {
  analyzeImageBatchWithFallback,
  ImageBatchTruncated,
} from "../src/runtime/methods/image-batch-request.js";

const pair: any[] = [
  { type: "text", text: "任务" },
  { type: "text", text: "图 1" },
  { type: "image", source: { type: "url", url: "a" } },
  { type: "text", text: "图 2" },
  { type: "image", source: { type: "url", url: "b" } },
];
const count = (content: any) => content.filter((item: any) => item.type === "image").length;
test("truncated pair retries each image in order and caches completed singles", async () => {
  const cache = new Map<string, string>();
  const calls: number[] = [];
  const remembered = async (content: any, suffix: string, run: () => Promise<string>) => {
    const key = `${suffix}:${JSON.stringify(content)}`;
    if (cache.has(key)) return cache.get(key)!;
    const result = await run();
    cache.set(key, result);
    return result;
  };
  let failSecond = true;
  const run = async (content: any) => {
    calls.push(count(content));
    if (count(content) === 2) throw new ImageBatchTruncated();
    if (content.at(-1).source.url === "b" && failSecond) {
      failSecond = false;
      throw Error("interrupted");
    }
    return content.at(-1).source.url;
  };
  await assert.rejects(analyzeImageBatchWithFallback(pair, run, remembered), /interrupted/);
  assert.deepEqual(calls, [2, 1, 1]);
  assert.equal(await analyzeImageBatchWithFallback(pair, run, remembered), "a\n\nb");
  assert.deepEqual(calls, [2, 1, 1, 1]);
  assert.equal(await analyzeImageBatchWithFallback(pair, run, remembered), "a\n\nb");
  assert.deepEqual(calls, [2, 1, 1, 1]);
});
test("exhaustion is remembered without returning truncated text", async () => {
  const one = pair.slice(0, 3);
  let saved: string | undefined;
  let requests = 0;
  const remembered = async (_content: unknown, _suffix: string, run: () => Promise<string>) =>
    (saved ??= await run());
  const run = async () => {
    requests += 1;
    throw new ImageBatchTruncated();
  };
  for (let i = 0; i < 2; i++) {
    await assert.rejects(
      analyzeImageBatchWithFallback(one, run, remembered),
      /单张图片分析仍被截断/,
    );
    assert.equal(requests, 2);
  }
});

test("a single image escalates its budget once only on an output limit", async () => {
  const budgets: boolean[] = [];
  const remembered = async (_content: unknown, _suffix: string, run: () => Promise<string>) =>
    run();
  const result = await analyzeImageBatchWithFallback(
    pair.slice(0, 3),
    async (_content, expanded) => {
      budgets.push(expanded);
      if (!expanded) throw new ImageBatchTruncated();
      return "analysis";
    },
    remembered,
  );
  assert.equal(result, "analysis");
  assert.deepEqual(budgets, [false, true]);
});
