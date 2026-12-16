import { test } from "node:test";
import assert from "node:assert/strict";
import { admitPrompt } from "../src/runtime/methods/prompt-admission.js";
import { commandPayloadSchemas } from "@zcode/shared/zcode-protocol-v4";

const guide = { kind: "guide" as const, foregroundExecutionId: "work" };
const idle = { kind: "idle" as const };
test("live voice cannot preempt, clear held inputs, attach to guide or bypass approval mode", () => {
  const valid = { text: "hello", requestedDelivery: "guide", liveTarget: guide, mode: "build" };
  const accepts = (o: unknown) => commandPayloadSchemas.sendText.safeParse(o).success;
  assert.ok(accepts(valid));
  assert.ok(accepts({ text: "hello", liveTarget: idle, mode: "build" }));
  for (const bad of [
    { mode: "yolo" },
    { planEnabled: true },
    { requestedDelivery: "queue" },
    { requestedDelivery: "startNow" },
    { heldQueueDisposition: "clearQueueAndSend" },
    { liveTarget: idle },
    { liveTarget: { kind: "guide" } },
    { attachments: [{ ref: "a", mime: "image/jpeg", fileName: "x", bytes: 1 }] },
  ])
    assert.equal(accepts({ ...valid, ...bad }), false);
  assert.ok(accepts({ text: "ordinary", requestedDelivery: "startNow", mode: "yolo" }));
});
test("late speech cannot become a new turn or a queued action", async () => {
  const ok = {
    hasActiveOrQueuedTurnWork: () => true,
    activeTurn: { steerable: true, turnId: "t" },
    activeForegroundExecution: { foregroundExecutionId: "work", controller: new AbortController() },
    steerTurn: async () => ({ kind: "queued", id: "g" }),
  };
  const send = (view: object, liveTarget: typeof idle | typeof guide = guide) =>
    admitPrompt.call(view as never, "test", undefined, { liveTarget, queueDelivery: "guide" });
  assert.equal((await send(ok)).kind, "queued");
  assert.equal((await send(ok, idle)).kind, "rejected");
  for (const stale of [
    { activeTurn: undefined },
    { activeTurn: { steerable: false } },
    { activeForegroundExecution: { foregroundExecutionId: "next" } },
    { hasActiveOrQueuedTurnWork: () => false },
  ])
    assert.equal((await send({ ...ok, ...stale })).kind, "rejected");
  ok.activeForegroundExecution.controller.abort();
  assert.equal((await send(ok)).kind, "rejected");
});
test("an accepted idle instruction returns precisely its own execution id", async () => {
  let commandId = "";
  const runtime = {
    hasActiveOrQueuedTurnWork: () => false,
    rootTraceContext: { traceId: "lab" },
    reserveTurnStart() {},
    enqueueRuntimeCommand(command: { id: string; resolve: (value: unknown) => void }) {
      commandId = command.id;
      command.resolve({});
    },
  };
  const receipt = await admitPrompt.call(runtime as never, "fixture", undefined, {
    liveTarget: idle,
  });
  assert.equal(receipt.kind, "started");
  assert.ok(commandId);
  assert.equal(receipt.foregroundExecutionId, commandId);
});
