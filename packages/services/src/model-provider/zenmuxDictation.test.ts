import { test } from "node:test";
import assert from "node:assert/strict";
import { transcribeZenMux } from "./zenmuxDictation.js";
import { encodeWave } from "@zcode/shared";
const wave = Buffer.from(encodeWave(new Float32Array(1600))).toString("base64");
test("Qwen ASR uses JSON WAV and returns plain editable text", async () => {
  const result = await transcribeZenMux(wave, "test", async (url, init) => {
    assert.equal(url, "https://zenmux.ai/api/v1/audio/transcriptions");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      model: "qwen/qwen-audio-3.1-asr-flash",
      input_audio: { format: "wav", data: wave },
    });
    return Response.json({ text: " 你好  " });
  });
  assert.deepEqual(result, { text: "你好" });
});
test("dictation rejects malformed media, missing credentials, server denial and empty speech", async () => {
  const never = async () => {
    throw Error("unexpected request");
  };
  assert.deepEqual(await transcribeZenMux("invalid", "test", never), { error: "invalid" });
  assert.deepEqual(await transcribeZenMux(wave, "", never), { error: "key" });
  assert.deepEqual(
    await transcribeZenMux(wave, "test", async () => new Response(null, { status: 403 })),
    { error: "access" },
  );
  assert.deepEqual(await transcribeZenMux(wave, "test", async () => Response.json({ text: " " })), {
    error: "empty",
  });
});
