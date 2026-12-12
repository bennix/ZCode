import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCompactPrompt } from "../src/compact/prompt.js";
import {
  bindCompactModel,
  formatCompactSummaryOrThrow,
} from "../src/runtime/methods/compact-active-helpers.js";

test("compact binds low independently and respects smaller limits", () => {
  const model = {
    options: { reasoningLevel: "high" },
    optionSpecs: { reasoningLevel: { values: ["low", "high"] }, maxOutputTokens: { max: 128000 } },
    bind(options: object) {
      return { ...this, options };
    },
  };
  assert.deepEqual(bindCompactModel(model as never).options, {
    reasoningLevel: "low",
    maxOutputTokens: 4096,
  });
  assert.equal(model.options.reasoningLevel, "high");
  model.optionSpecs.maxOutputTokens.max = 2048;
  assert.equal(bindCompactModel(model as never).options.maxOutputTokens, 2048);
  model.optionSpecs.reasoningLevel.values = ["disabled", "enabled"];
  assert.equal(bindCompactModel(model as never), model);
});

test("compact preserves instructions and rejects partial handoffs", () => {
  const prompt = buildCompactPrompt("Keep the render path");
  assert.match(prompt, /Keep the render path/);
  assert.doesNotMatch(prompt, /<analysis>/);
  const format = (text: string, finishReason: string) =>
    formatCompactSummaryOrThrow(
      { extractToolCallsFromResult: () => [] } as never,
      { text, finishReason, usage: {} } as never,
    );
  assert.throws(() => format("partial", "length"));
  assert.throws(() => format("<summary>partial", "stop"));
  assert.match(format("<summary>verified</summary>", "stop"), /verified/);
});
