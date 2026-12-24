import test from "node:test";
import assert from "node:assert/strict";
import { previewSkyDive } from "../src/lib/skyDive.js";

test("quick answers use the local clock and bounded arithmetic only", () => {
  const now = new Date(2026, 8, 12, 9, 15);
  const preview = (s: string) => previewSkyDive(s, "zh-CN", now);
  assert.match(preview("现在几点？").answer ?? "", /09:15/);
  assert.match(preview("today's date").answer ?? "", /2026/);
  assert.equal(preview("计算 12.5 × -2 =").answer, "-25");
  assert.equal(preview("what is 0.1 + 0.2?").answer, "0.3");
  assert.ok(preview("3 / 0").invalid);
  assert.ok(preview("1 + 2 * 3").invalid);
  assert.equal(preview("alert(1)").answer, undefined);
  assert.equal(preview("time then delete the report").answer, undefined);
  assert.ok(preview("停止！").invalid);
});
test("the preview preserves full instructions and flags side effects in either language", () => {
  const preview = (s: string) => previewSkyDive(s, "en-US");
  assert.deepEqual(preview("打开日历，然后查看周五日程").steps, ["打开日历", "查看周五日程"]);
  assert.deepEqual(preview("Open Notes and then share the note").steps, [
    "Open Notes",
    "share the note",
  ]);
  for (const text of [
    "删除备份",
    "发送邮件",
    "支付",
    "Send the email",
    "Open notes\nPublish it",
    "rm -rf temp",
  ])
    assert.ok(preview(text).sensitive, text);
  assert.ok(!preview("open calendar").sensitive);
});

test("mixed Chinese and English keep identifiers across preview steps", () => {
  for (const locale of ["en-US", "zh-CN"]) {
    const preview = previewSkyDive(
      "用 Skyfall 打开 Safari，then 搜索机器学习, and then send 给 Alice",
      locale,
    );
    assert.deepEqual(preview.steps, ["用 Skyfall 打开 Safari", "搜索机器学习", "send 给 Alice"]);
    assert.equal(preview.sensitive, true);
  }
});
