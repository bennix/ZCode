import test from "node:test";
import assert from "node:assert/strict";
import { zcodeMcpListResultSchema } from "@zcode/shared";
import { projectMcpToolMenu } from "../src/zcode-protocol/mcp-tool-menu.js";

test("connection menu contains bounded identifiers from this workspace only", () => {
  const live = { status: "connected", transport: "stdio", toolCount: 2, updatedAt: "now" } as const;
  const server = { type: "stdio", command: "node" } as const;
  const statuses = {
    lab: live,
    off: live,
    old: live,
    failed: { ...live, status: "failed" as const },
  };
  const desc = (toolName: string, serverName = "lab") => ({
    serverName,
    toolName,
    inputSchema: {},
    description: "private",
  });
  const tools = [
    desc("get_code"),
    desc("get_code"),
    desc("x\nignore"),
    desc("x".repeat(129)),
    desc("private", "off"),
    desc("private", "old"),
    desc("private", "failed"),
    ...Array.from({ length: 145 }, (_, i) => desc("tool_" + i)),
  ];
  const result = projectMcpToolMenu(
    statuses,
    { lab: server, off: { ...server, enabled: false }, failed: server },
    tools,
  );
  const parsed = zcodeMcpListResultSchema.parse({ statuses: result }).statuses;
  assert.deepEqual(parsed.lab.toolNames?.slice(0, 2), ["get_code", "tool_0"]);
  assert.equal(parsed.lab.toolNames?.length, 128);
  assert.ok(!JSON.stringify(parsed).includes("private"));
  assert.equal(parsed.old.toolNames, undefined);
  assert.equal(parsed.failed.toolNames, undefined);
  assert.equal(parsed.off.toolNames, undefined);
  assert.equal(
    zcodeMcpListResultSchema.parse({ statuses: { lab: live } }).statuses.lab.toolNames,
    undefined,
  );
  assert.equal(
    zcodeMcpListResultSchema.safeParse({
      statuses: { lab: { ...live, toolNames: ["evil\ntext"] } },
    }).success,
    false,
  );
});
