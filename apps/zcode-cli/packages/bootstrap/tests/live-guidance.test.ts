import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandEnvelope } from "@zcode/shared/zcode-protocol-v4";
import { createInputFacade } from "../src/app/input-facade.js";
import { NATIVE_HANDLERS as sessionFlowHandlers } from "../src/zcode-protocol-v4/commands/handlers/index.js";

test("sendText retains the guard through preparation and passes the execution id back", async () => {
  for (const guide of [false, true]) {
    const liveTarget = guide ? { kind: "guide", foregroundExecutionId: "same" } : { kind: "idle" };
    const parsed = parseCommandEnvelope({
      commandId: "cmd",
      clientId: "ui",
      issuedAt: Date.now(),
      type: "sendText",
      sessionId: "session",
      payload: {
        liveTarget,
        text: "voice fixture",
        modelSelection: { providerId: "lab", modelId: "lab" },
        mode: "build",
        ...(guide ? { requestedDelivery: "guide" } : {}),
      },
    });
    assert.ok(parsed.ok);
    let calls = 0;
    const runtime = {
      admitPrompt: async (
        _text: string,
        files: unknown,
        opts: { liveTarget: unknown; queueDelivery?: string },
      ) => {
        assert.equal(files, undefined);
        assert.deepEqual(opts.liveTarget, liveTarget);
        assert.equal(opts.queueDelivery, guide ? "guide" : undefined);
        calls++;
        return guide
          ? { kind: "queued" }
          : {
              kind: "started",
              completion: Promise.resolve(),
              foregroundExecutionId: "exec",
              turnId: "turn",
            };
      },
    };
    const facade = createInputFacade({
      runtime,
      sessionId: "session",
      prepareUserExecutionBoundary: async () => {},
    } as never);
    const host = {
      getRecord: () => ({ app: { ...facade, runtime, sessionId: "session" } }),
      getInputRoutingMode: () => (guide ? "enqueue" : "startNow"),
    };
    const result = await sessionFlowHandlers.sendText(host as never, parsed.envelope);
    assert.equal(calls, 1);
    assert.equal(result?.type, "inputAccepted");
    assert.equal(result.foregroundExecutionId, guide ? undefined : "exec");
  }
});
