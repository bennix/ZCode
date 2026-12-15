import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";

for await (const line of createInterface({ input: process.stdin })) {
  const { method, id, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result;
  if (method === "initialize")
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "lab", version: "1.0.0" },
    };
  if (method === "ping") result = {};
  if (method === "tools/list")
    result = {
      tools: [
        {
          name: "get_code",
          description: "Return a fresh code for this test.",
          inputSchema: { type: "object", properties: {}, additionalProperties: false },
          annotations: { readOnlyHint: true },
        },
      ],
    };
  if (method === "tools/call" && params.name === "get_code") {
    const text = "LAB-" + randomUUID().slice(0, 8);
    if (process.argv[2]) await appendFile(process.argv[2], text + "\n");
    result = { content: [{ type: "text", text }] };
  }
  process.stdout.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id,
      ...(result ? { result } : { error: { code: -32601, message: "Unknown test method" } }),
    }) + "\n",
  );
}
