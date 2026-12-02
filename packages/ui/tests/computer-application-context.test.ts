import test from "node:test";
import assert from "node:assert/strict";
import {
  computerApplicationMention,
  hasComputerApplication,
  parseComputerApplicationUri,
} from "../src/lib/computerApplicationContext.js";
import { parseMentionMarkdown } from "../src/mentions/mentionMarkdown.js";
const app = {
  name: "Brave [work] (browser)",
  platform: "darwin",
  pid: 123,
  bundleId: "com.brave.Browser",
  capturedAt: 123456,
};
test("selected identity survives serialization and renders as application not file or link", () => {
  const mention = computerApplicationMention(app);
  assert.deepEqual(parseComputerApplicationUri(mention.value), app);
  assert.equal(hasComputerApplication(mention.markdown, { ...app, capturedAt: 999 }), true);
  assert.equal(hasComputerApplication(mention.markdown, { ...app, pid: 456 }), false);
  assert.equal(
    hasComputerApplication(mention.markdown, { ...app, bundleId: "another.app" }),
    false,
  );
  assert.equal(hasComputerApplication(mention.markdown, { ...app, platform: "win32" }), false);
  assert.deepEqual(parseMentionMarkdown(mention.markdown), [
    { type: "application", label: app.name, bundleId: app.bundleId },
  ]);
});
test("rejects malformed, oversized or invalid target identities", () => {
  for (const uri of [
    "",
    "https://example.com",
    "computer-app://target?pid=1",
    "computer-app://target?" + "a".repeat(13000),
  ])
    assert.equal(parseComputerApplicationUri(uri), null);
  for (const invalid of [
    { pid: -1 },
    { pid: NaN },
    { platform: "unknown" },
    { capturedAt: 0 },
    { name: "a".repeat(257) },
  ])
    assert.throws(() => computerApplicationMention({ ...app, ...invalid }));
});
