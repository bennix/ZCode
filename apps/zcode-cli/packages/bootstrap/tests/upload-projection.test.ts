import assert from "node:assert/strict";
import test from "node:test";
import { createSessionEvent, SessionEventType } from "@zcode/contracts";
import { ProductProjection } from "../src/zcode-protocol-v4/product-projection.ts";
import { sessionControlSchema } from "@zcode/shared/zcode-protocol-v4";
test("desktop and replayed request progress is bounded, scoped and cleared", () => {
  const p = new ProductProjection("session", "epoch");
  let sequence = 0;
  const apply = (
    type: typeof SessionEventType.TurnStarted | typeof SessionEventType.ModelNetworkStatus,
    payload: unknown,
    turn = "turn",
  ) =>
    p.applyEvent(
      createSessionEvent(type, "session" as never, payload as never, {
        turnId: turn as never,
        sequenceNumber: ++sequence,
      }),
    );
  apply(SessionEventType.TurnStarted, { turnNumber: 0, input: "send", messageId: "m" });
  const progress = (sentBytes: number, turn = "turn") =>
    apply(
      SessionEventType.ModelNetworkStatus,
      { type: "model_upload_progress", totalBytes: 1000, sentBytes, requestId: "req" },
      turn,
    );
  progress(0);
  progress(250);
  progress(900, "old");
  progress(200);
  assert.equal(p.getSnapshot().control.apiUpload?.percent, 25);
  progress(1000);
  assert.equal(sessionControlSchema.parse(p.getSnapshot().control).apiUpload?.percent, 100);
  apply(SessionEventType.ModelNetworkStatus, { type: "model_request_completed", requestId: "req" });
  progress(980);
  assert.equal(p.getSnapshot().control.apiUpload, null);
});
