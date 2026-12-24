import test from "node:test";
import assert from "node:assert/strict";
import {
  SpeechGate,
  frameChanged,
  voiceStop,
  GuidanceGate,
  liveRoute,
  liveStopTarget,
} from "../src/lib/liveGuidance.js";

test("an accepted guide belongs to its original foreground even if the ACK has no execution id", () => {
  const guide = { kind: "guide", foregroundExecutionId: "original" } as const;
  assert.equal(liveStopTarget(guide, undefined), "original");
  assert.equal(liveStopTarget(guide, "another"), "original");
  assert.equal(liveStopTarget({ kind: "idle" }, "ack"), "ack");
  assert.equal(liveStopTarget({ kind: "idle" }, undefined), undefined);
});

const silence = new Float32Array(1024);
const speech = new Float32Array(1024).fill(0.15);
test("silence and clicks stay local, cut only after a complete phrase", () => {
  const gate = new SpeechGate();
  for (let i = 0; i < 400; i++) assert.equal(gate.push(silence), null);
  gate.push(speech);
  for (let i = 0; i < 80; i++) assert.equal(gate.push(silence), null);
  for (let i = 0; i < 8; i++) assert.equal(gate.push(speech), null);
  for (let i = 0; i < 78; i++) assert.equal(gate.push(silence), null);
  const audio = gate.push(silence);
  assert.ok(audio instanceof Float32Array && audio.includes(speech[0]!));
  assert.equal(gate.push(silence), null);
});
test("overlong audio cannot execute a partial instruction", () => {
  const gate = new SpeechGate();
  let result;
  for (let i = 0; i < 1000; i++) {
    result = gate.push(speech);
    if (result) break;
  }
  assert.equal(result, "long");
  // 超长句中剩余的声音不能作为一条新指令，必须先等到完整静音。
  for (let i = 0; i < 40; i++) assert.equal(gate.push(speech), null);
  for (let i = 0; i < 80; i++) assert.equal(gate.push(silence), null);
  for (let i = 0; i < 4; i++) gate.push(speech);
  for (let i = 0; i < 78; i++) gate.push(silence);
  assert.ok(gate.push(silence) instanceof Float32Array);
});
test("voice interrupt takes precedence over sending, without matching ordinary speech", () => {
  for (const command of [
    "停！",
    "停止执行。",
    "紧急停止",
    "Stop.",
    " stop now ",
    "取消操作",
    "取消",
    "取消监听。",
    "停止监听",
    "Cancel!",
    "Stop listening.",
    "停一下",
  ])
    assert.ok(voiceStop(command), command);
  for (const command of [
    "不要停止",
    "停止播放音乐",
    "不要取消",
    "取消预约",
    "cancel my order",
    "stopwatch",
    "",
  ])
    assert.equal(voiceStop(command), false);
});
test("frame history ignores JPEG jitter, not a significant change", () => {
  const last = new Uint8Array(2000).fill(30);
  assert.equal(frameChanged(null, last), true);
  assert.equal(frameChanged(last, last.slice()), false);
  assert.equal(frameChanged(last, new Uint8Array(2000).fill(32)), false);
  assert.equal(frameChanged(last, last.slice().fill(240, 10, 30)), true);
});
test("preview never submits, arming does not promote a previous utterance or duplicate a command", () => {
  const gate = new GuidanceGate();
  assert.equal(gate.decide("点击", false, 100), "preview");
  assert.equal(gate.decide("点击", true, 200), "send");
  assert.equal(gate.decide("点击。", true, 2100), "duplicate");
  assert.equal(gate.decide("点击", true, 6700), "send");
  assert.equal(gate.decide("停止", true, 6800), "stop");
  assert.equal(gate.decide("stop", false, 7000), "stop");
});
test("route is fenced by live session and foreground work, no silent queue on held input", () => {
  const pane = {
    sessionId: "s",
    logEpoch: "epoch",
    inputRouting: { mode: "startNow" },
    control: { canStop: false, activeWorks: [] },
  };
  assert.equal(liveRoute(pane, "s"), "epoch/idle");
  assert.equal(liveRoute(pane, "other"), null);
  assert.equal(liveRoute(pane, null), null);
  for (const mode of ["reject", "choice", "enqueue", "guide"])
    assert.equal(liveRoute({ ...pane, inputRouting: { mode } }, "s"), null);
  const busy = {
    ...pane,
    control: {
      canStop: true,
      activeWorks: [{ kind: "primaryTurn", foregroundExecutionId: "turn1" }],
    },
  };
  for (const mode of ["enqueue", "guide"])
    assert.equal(liveRoute({ ...busy, inputRouting: { mode } }, "s"), "epoch/guide/turn1");
  assert.equal(
    liveRoute(
      {
        ...busy,
        inputRouting: { mode: "guide" },
        control: { canStop: true, activeWorks: [{ kind: "compact", foregroundExecutionId: "x" }] },
      },
      "s",
    ),
    null,
  );
});
test("only more than five seconds of consecutive silence sends, once and without the wait", () => {
  const gate = new SpeechGate();
  for (let i = 0; i < 4; i++) gate.push(speech);
  assert.ok(gate.level > 0);
  for (let i = 0; i < 78; i++) assert.equal(gate.push(silence), null);
  assert.equal(gate.push(new Float32Array(128)), null);
  assert.equal(gate.silenceMs, 5000);
  assert.equal(gate.level, 0);
  assert.equal(gate.push(speech), null);
  assert.equal(gate.silenceMs, 0);
  for (let i = 0; i < 78; i++) assert.equal(gate.push(silence), null);
  const audio = gate.push(silence);
  assert.ok(audio instanceof Float32Array);
  assert.equal(audio.length, 80000 + (5 + 2) * 1024);
  assert.equal(audio[80000 + 4 * 1024], speech[0]);
  for (let i = 0; i < 100; i++) assert.equal(gate.push(silence), null);
  assert.equal(gate.silenceMs, 0);
});
test("waiting for the end of a valid long phrase does not exhaust its audio budget", () => {
  const gate = new SpeechGate();
  for (let i = 0; i < 937; i++) assert.equal(gate.push(speech), null);
  for (let i = 0; i < 78; i++) assert.equal(gate.push(silence), null);
  assert.ok(gate.push(silence) instanceof Float32Array);
});

test("mixed stop commands only stop as a complete utterance", () => {
  const gate = new GuidanceGate();
  for (const words of [
    "停止 listening",
    "Stop 监听！",
    "SkyDive，停止",
    "Skyfall stop listening",
    "请 stop",
  ]) {
    assert.equal(gate.decide(words, true, 100), "stop");
  }
  assert.equal(gate.decide("在 Notes 输入 stop 监听", true, 200), "send");
});
