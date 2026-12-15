import assert from "node:assert/strict";
import { test } from "node:test";
import { createOpenAIResponsesJsonCompatFetch } from "../src/model/openai-responses-json-compat.js";
const endpoint = "https://zenmux.ai/api/v1/responses";
const model = "openai/gpt-6.3-astra";
const audio = {
  type: "input_file",
  filename: "sound.wav",
  file_data: "data:audio/wav;base64,UklGRg==",
};
const pdf = {
  type: "input_file",
  filename: "note.pdf",
  file_data: "data:application/pdf;base64,QQ==",
};
test("Astra Responses translates only audio files and keeps PDFs", async () => {
  const send = createOpenAIResponsesJsonCompatFetch(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.input[0].content, [
      { type: "input_audio", audio_url: audio.file_data },
      pdf,
    ]);
    return Response.json({ output: [] });
  });
  await send(endpoint, {
    body: JSON.stringify({ model, input: [{ role: "user", content: [audio, pdf] }] }),
  });
});
test("Astra preserves MCP calls, tools and tool outputs when adapting audio", async () => {
  const call = {
    type: "function_call",
    name: "mcp__lab__get_code",
    call_id: "lab",
    arguments: "{}",
  };
  const output = { type: "function_call_output", call_id: "lab", output: "test result" };
  const tools = [{ type: "function", name: call.name, parameters: { type: "object" } }];
  const request = { model, tools, input: [{ role: "user", content: [audio] }, call, output] };
  await createOpenAIResponsesJsonCompatFetch(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body.input.slice(1), [call, output]);
    assert.deepEqual(body.tools, tools);
    assert.equal(body.input[0].content[0].type, "input_audio");
    return Response.json({ output: [] });
  })(endpoint, { body: JSON.stringify(request) });
});
test("other routes do not rewrite audio", async () => {
  for (const [url, id] of [
    [endpoint, "another"],
    ["https://example.org/responses", model],
  ] as const) {
    const body = JSON.stringify({ model: id, input: [{ role: "user", content: [audio] }] });
    await createOpenAIResponsesJsonCompatFetch(async (_, init) => {
      assert.equal(init?.body, body);
      return Response.json({});
    })(url, { body });
  }
});
