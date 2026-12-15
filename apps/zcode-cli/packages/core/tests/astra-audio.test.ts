import assert from "node:assert/strict";
import test from "node:test";
import { encodeWave } from "@zcode/shared";
import { resolveTurnAttachments } from "../src/runtime/helpers/attachments.js";
import { projectMessagesForInputFormat } from "../src/runtime/helpers/media-capability.js";
import { filePartToContentBlock } from "../src/agent/file-part-hydration.js";
test("WAV remains a binary file across admission, projection and restore", async () => {
  const wave =
    "data:audio/wav;base64," + Buffer.from(encodeWave(new Float32Array(16000))).toString("base64");
  const [result] = await resolveTurnAttachments(
    [{ type: "file", mimeType: "audio/wav", content: wave, filename: "sound.wav" }],
    { workingDirectory: "/", traceContext: {} as never },
  );
  assert.equal(result?.contentBlock?.type, "file");
  const restored = await filePartToContentBlock(
    { mime: "audio/wav", url: wave, filename: "sound.wav" } as never,
    undefined,
  );
  assert.equal(restored.type, "file");
  if (restored.type !== "file") return;
  assert.equal(restored.dataUrl, wave);
  const messages = [{ role: "user" as const, content: [restored] }];
  const format = {
    supportsText: true,
    supportsImage: true,
    supportsPdf: true,
    supportsVideo: true,
    supportsAudio: false,
  };
  assert.equal(projectMessagesForInputFormat(messages, format).omittedMediaCount, 1);
  assert.equal(
    projectMessagesForInputFormat(messages, { ...format, supportsAudio: true }).retainedMediaCount,
    1,
  );
});
