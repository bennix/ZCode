import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveProtocol, VoiceTurn, pcm16 } from "../src/lib/liveStreamProtocol.js";

test("Gemini sends no tools in talk mode, decodes voice, text and interruptions", () => {
  const g = new LiveProtocol("gemini");
  const setup = g.setup("test", false) as any;
  assert.equal(setup.setup.model, "models/test");
  assert.equal(setup.setup.tools, undefined);
  assert.deepEqual(g.audio("abc"), {
    realtimeInput: { audio: { data: "abc", mimeType: "audio/pcm;rate=16000" } },
  });
  assert.equal((g.frame("abc")[0] as any).realtimeInput.video.mimeType, "image/jpeg");
  assert.deepEqual(g.read({ setupComplete: {} }), [{ type: "ready" }]);
  assert.deepEqual(
    g
      .read({
        serverContent: {
          inputTranscription: { text: "hi" },
          outputTranscription: { text: "yes" },
          modelTurn: { parts: [{ inlineData: { data: "AAA=" } }] },
          turnComplete: true,
        },
      })
      .map((x) => x.type),
    ["input", "audio", "output", "done"],
  );
  assert.deepEqual(g.read({ serverContent: { interrupted: true } }), [{ type: "interrupt" }]);
});
test("OpenAI audio and bounded frames, function output and captions", () => {
  const o = new LiveProtocol("openai");
  const setup = o.setup("test", true) as any;
  assert.equal(setup.session.tools[0].name, "forward_voice");
  assert.equal(setup.session.audio.input.format.rate, 24000);
  assert.equal((o.audio("abc") as any).type, "input_audio_buffer.append");
  o.frame("1");
  o.frame("2");
  assert.equal((o.frame("3")[1] as any).type, "conversation.item.delete");
  assert.equal(o.result("one", true).length, 2);
  assert.deepEqual(o.read({ type: "response.done", response: { status: "incomplete" } }), [
    { type: "error" },
  ]);
  assert.equal(
    o.read({ type: "conversation.item.input_audio_transcription.completed", transcript: "stop" })[0]
      ?.type,
    "input",
  );
  assert.equal(o.read({ type: "response.output_audio.delta", delta: "AAA=" })[0]?.type, "audio");
  assert.equal(o.read({ type: "input_audio_buffer.speech_started" })[0]?.type, "interrupt");
  assert.equal(o.read({ type: "error", error: { message: "never echo" } })[0]?.type, "error");
  assert.deepEqual(
    [...Buffer.from(pcm16(new Float32Array([-1, 0, 1])), "base64")],
    [0, 128, 0, 0, 255, 127],
  );
});
test("only fresh matching human speech, never replay or model-generated instructions", () => {
  const turn = new VoiceTurn();
  const accept = (id: string, words: string, input: string) =>
    turn.reserve(id) && turn.accept(words, input);
  assert.ok(turn.reserve("cancelled"));
  turn.end();
  assert.ok(!turn.reserve("cancelled"));
  assert.equal(accept("a", "hello", "hello"), false);
  turn.start();
  assert.equal(accept("b", "click", "delete"), false);
  turn.start();
  assert.equal(accept("c", "Click.", "click"), true);
  assert.equal(accept("d", "click", "click"), false);
  turn.start();
  assert.equal(accept("c", "click", "click"), false);
  turn.start();
  assert.equal(accept("number", "Enter 15", "Enter 1.5"), false);
  turn.end();
  assert.equal(accept("e", "click", "click"), false);
});

test("both locales cover the same live controls, accessibility text and placeholders", async () => {
  const { default: zh } = await import("../src/i18n/locales/zh-CN.js");
  const { default: en } = await import("../src/i18n/locales/en-US.js");
  const keys = (messages: Record<string, string>) =>
    Object.keys(messages)
      .filter((k) => k.startsWith("chat.live.") || k.startsWith("chat.sky."))
      .sort();
  assert.deepEqual(keys(zh), keys(en));
  for (const k of keys(zh)) {
    assert.ok(zh[k]?.trim() && en[k]?.trim());
    assert.doesNotMatch(en[k]!, /[\u4e00-\u9fff]/u);
    assert.deepEqual(zh[k]!.match(/\{\w+\}/gu)?.sort(), en[k]!.match(/\{\w+\}/gu)?.sort());
  }
});

test("ZenMux stays on the configured provider even when its model ID starts with openai", async () => {
  const { liveChannels, completedReply } = await import("../src/lib/liveChannels.js");
  const zen = {
    enabled: true,
    providerId: "p",
    templateId: "zenmux",
    effectiveConfig: { api: { baseUrl: "https://zenmux.ai/api/v1" } },
  };
  const google = {
    enabled: true,
    providerId: "g",
    effectiveConfig: { api: { baseUrl: "https://generativelanguage.googleapis.com/v1beta" } },
  };
  assert.deepEqual(liveChannels([zen], "p"), []);
  assert.deepEqual(liveChannels([zen, google], "p"), []);
  assert.deepEqual(liveChannels([zen, google], "g"), ["gemini"]);
  assert.deepEqual(liveChannels([{ ...google, enabled: false }], "g"), []);
  const rows = [
    { kind: "turnHeader", sourceCommandId: "this", turnId: "a", state: "completedSuccess" },
    { kind: "assistantText", turnId: "a", state: "complete", text: "Done." },
    { kind: "reasoning", turnId: "a", text: "hidden" },
    { kind: "assistantText", turnId: "b", state: "complete", text: "other" },
  ];
  assert.equal(completedReply(rows as never, "this"), "Done.");
  assert.equal(completedReply(rows as never, "old"), "");
  rows[0].state = "failed";
  assert.equal(completedReply(rows as never, "this"), "");
});
