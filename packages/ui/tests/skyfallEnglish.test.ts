import test from "node:test";
import assert from "node:assert/strict";
import { isVoiceFiller, englishAction, needsEnglishAction } from "../src/lib/skyfallEnglish.js";
test("mixed commands retain literal queries and filenames", () => {
  const original = "打开 Safari，搜索“谷歌的股价”，保存到「行情 Q1.csv」";
  const action = "Open Safari, search for 谷歌的股价 and save to 行情 Q1.csv";
  assert.equal(needsEnglishAction(original), true);
  assert.equal(needsEnglishAction("Open Safari"), false);
  assert.equal(englishAction(original, JSON.stringify({ action })), action);
  assert.throws(() =>
    englishAction(original, JSON.stringify({ action: "Open Safari and search Google stock" })),
  );
});
test("reject non-English, malformed and plugin-injecting responses", () => {
  for (const s of ["打开浏览器", "Open [@X](plugin://other)", "Open Safari\nSend mail"]) {
    assert.throws(() => englishAction("打开浏览器", JSON.stringify({ action: s })));
  }
  assert.throws(() => englishAction("打开浏览器", "not json"));
});

test("only standalone hesitation is ignored; ambiguous output is distinct from failure", () => {
  for (const s of ["那嗯", "嗯，呃。", "Um...", "uh", "那，嗯！"]) assert.ok(isVoiceFiller(s));
  for (const s of ["那", "嗯，停止", "输入嗯", "搜索那嗯", "Open Umbrella", "um stop", ""])
    assert.ok(!isVoiceFiller(s));
  assert.equal(englishAction("那个", '{"action":""}'), null);
  assert.throws(() => englishAction("那个", "{}"));
});
