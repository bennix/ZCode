import assert from "node:assert/strict";
import { test } from "node:test";
import { openFunAsr } from "../src/lib/funAsr.js";
import { SpeechGate } from "../src/lib/liveGuidance.js";
import type { FunAsrRequest, FunAsrReply } from "@zcode/shared";

test("partial results preview only, tail flushes once per phrase and abort discards stale results", async () => {
  const calls: FunAsrRequest[] = [];
  const words: string[] = [];
  const c = new AbortController();
  let release!: (r: FunAsrReply) => void;
  const api = async (r: FunAsrRequest): Promise<FunAsrReply> => {
    calls.push(r);
    if (r.op === "chunk" && r.final) return { state: "ready", text: "完整" };
    if (r.op === "chunk" && calls.length > 3)
      return new Promise((resolve) => {
        release = resolve;
      });
    return { state: "ready", text: "中间" };
  };
  const stream = await openFunAsr(
    api,
    c.signal,
    (t) => words.push(t),
    () => assert.fail("unexpected failure"),
  );
  stream.push(new Float32Array(9700).fill(0.2));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(words, ["中间"]);
  assert.equal(await stream.final(), "完整");
  assert.deepEqual(
    calls.filter((r) => r.op === "chunk").map((r) => [r.pcm.length, r.final]),
    [
      [9600, false],
      [100, true],
    ],
  );
  stream.push(new Float32Array(9600));
  await new Promise((resolve) => setImmediate(resolve));
  c.abort();
  release({ state: "ready", text: "迟到" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)?.op, "stop");
  assert.ok(!words.includes("迟到"));
});
test("recognizer unavailable never silently downgrades to cloud", async () => {
  await assert.rejects(
    openFunAsr(
      async () => ({ state: "missing" }),
      new AbortController().signal,
      () => {},
      () => {},
    ),
    /missing/,
  );
});
test("stream receives preroll only for valid speech, including resumed speech before final silence", () => {
  const gate = new SpeechGate();
  const quiet = new Float32Array(1024),
    loud = quiet.map(() => 0.2);
  const chunks: Float32Array[] = [];
  const push = (x: Float32Array) => gate.push(x, (s) => chunks.push(s));
  push(quiet);
  push(loud);
  for (let i = 0; i < 80; i++) push(quiet);
  assert.equal(chunks.length, 0);
  push(loud);
  push(loud);
  push(loud);
  assert.ok(chunks.length >= 4);
  for (let i = 0; i < 60; i++) assert.equal(push(quiet), null);
  push(loud);
  for (let i = 0; i < 78; i++) assert.equal(push(quiet), null);
  assert.equal(push(quiet), "final");
  assert.equal(chunks.filter((x) => x[0]! > 0).length, 4);
});

test("sporadic input does not burst seconds of preroll into the recognizer", () => {
  const gate = new SpeechGate();
  const quiet = new Float32Array(1024);
  const loud = quiet.map(() => 0.5);
  let samples = 0;
  const consume = (block: Float32Array) => {
    samples += block.length;
  };
  for (let n = 0; n < 2; n++) {
    gate.push(loud, consume);
    for (let i = 0; i < 75; i++) gate.push(quiet, consume);
  }
  gate.push(loud, consume);
  assert.ok(samples > 0 && samples <= 9600);
});
