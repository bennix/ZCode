import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { tsImport } from "tsx/esm/api";
import { WebSocket, WebSocketServer } from "ws";
import { chromium } from "playwright-core";
import { installGuidanceFixture } from "./fixtures/live-guidance.mjs";

const { openGuidanceSocket } = await tsImport(
  "../../desktop/src/main/desktopGuidanceStream.ts",
  import.meta.url,
);
const wait = async (fn) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail("missing loopback event");
};

test(
  "isolated window + synthetic speech → loopback duplex, localized controls, one fixture action, barge-in and stop",
  { timeout: 50000 },
  async () => {
    const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(server, "listening");
    const browser = await chromium.launch({
      channel: "chrome",
      headless: true,
      args: ["--mute-audio"],
    });
    const page = await browser.newPage({ viewport: { width: 424, height: 360 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(6000);
    let bridge;
    let peer;
    let active;
    const messages = [];
    const send = (o) => peer.send(JSON.stringify(o));
    server.on("connection", (ws) => {
      peer = ws;
      ws.on("message", (raw) => {
        const m = JSON.parse(raw.toString());
        messages.push(m);
      });
    });
    const id = (n) => page.getByTestId("live-" + n);
    const shot = async (name) => {
      if (process.env.ZEN_LIVE_SHOTS)
        await page.screenshot({ path: process.env.ZEN_LIVE_SHOTS + "/" + name + ".png" });
    };
    const file = process.env.ZEN_TEST_SYNTHETIC_WAV;
    const wave = file ? (await readFile(file)).toString("base64") : null;
    const speak = () =>
      page.evaluate((w) => (w ? window.synthetic(w) : window.speak("fixture")), wave);
    const mic = () => messages.map((m) => m.realtimeInput?.audio?.data ?? m.audio).filter(Boolean);
    const frames = () =>
      messages
        .map((m) => m.realtimeInput?.video?.data ?? m.item?.content?.[0]?.image_url)
        .filter(Boolean);
    try {
      await page.exposeFunction("openStream", (req) => {
        assert.equal(req.key, "fixture-only");
        active = req.id;
        bridge = openGuidanceSocket(
          req,
          (event) => {
            void page.evaluate((e) => window.packet?.(e), event).catch(() => {});
          },
          () => new WebSocket("ws://127.0.0.1:" + server.address().port),
        );
        return !!bridge;
      });
      await page.exposeFunction("closeStream", (token) => {
        if (token === active) bridge?.close();
      });
      await page.exposeFunction("writeStream", (p) => {
        if (p.id === active) bridge?.send(p.data);
      });
      const popup = page.waitForEvent("popup");
      await installGuidanceFixture(page);
      const target = await popup;
      await page.exposeFunction("actOnFixture", async () => {
        await target.locator("canvas").click({ position: { x: 85, y: 112 } });
      });
      await id("mode").waitFor();
      const open = async (provider) => {
        await id("mode").selectOption(provider);
        await id("list").click();
        await id("window").selectOption("window:44:0");
        await id("preview").click();
        await id("key").waitFor();
        assert.equal(await id("key").inputValue(), "");
        await id("key").fill("sk-subs-fixture");
        assert.ok(await id("talk").isDisabled());
        await id("key").fill("fixture-only");
      };
      await open("gemini");
      assert.equal(await id("talk").innerText(), "Talk only");
      await shot("call-en");
      await page.evaluate(() => window.changeLocale("zh-CN"));
      await page.getByRole("button", { name: "仅通话" }).waitFor();
      assert.equal(await id("key").getAttribute("aria-label"), "本次连接的官方 API 密钥");
      await shot("call-zh");
      await speak();
      assert.equal(messages.length, 0);
      assert.equal(await page.evaluate(() => stats.asr), 0);
      await id("talk").click();
      await wait(() => messages.length > 0);
      assert.equal(messages[0].setup.tools, undefined);
      assert.equal(mic().length, 0);
      send({ setupComplete: {} });
      await wait(() => mic().length > 1 && frames().length === 1);
      assert.ok(frames()[0].startsWith("/9j/"));
      await speak();
      assert.ok(mic().some((data) => Buffer.from(data, "base64").some((v) => v !== 0)));
      assert.equal(frames().length, 1);
      const voice = wave
        ? Buffer.from(wave, "base64")
            .subarray(Buffer.from(wave, "base64").indexOf("data") + 8)
            .toString("base64")
        : Buffer.alloc(46080).toString("base64");
      send({
        serverContent: {
          inputTranscription: { text: "Press the blue button" },
          outputTranscription: { text: "I see it." },
          modelTurn: { parts: [{ inlineData: { data: voice } }] },
        },
      });
      await id("reply").getByText("I see it.").waitFor();
      await page.waitForFunction(() => stats.played === 1);
      send({ serverContent: { interrupted: true } });
      await page.waitForFunction(() => stats.cleared === 1);
      await page.evaluate(() => window.paint());
      await wait(() => frames().length === 2);
      send({
        toolCall: {
          functionCalls: [
            { name: "forward_voice", id: "preview", args: { words: "Press the blue button" } },
          ],
        },
      });
      await id("mode").waitFor();
      assert.equal(await target.title(), "Isolated blue button");
      assert.equal(await page.evaluate(() => stats.sent.length), 0);
      assert.match(await id("panel").innerText(), /实时连接中断/u);
      assert.ok(await id("expand").isVisible());
      assert.equal(await page.evaluate(() => stats.mode), "setup");
      await page.evaluate(() => document.documentElement.classList.add("dark", "theme-zai-dark"));
      messages.length = 0;
      await open("openai");
      assert.equal(await page.evaluate(() => stats.mode), "preview");
      await id("arm").click();
      await wait(() => messages[0]?.type === "session.update");
      assert.equal(messages[0].session.tools[0].name, "forward_voice");
      send({ type: "session.updated" });
      await wait(() => mic().length > 1 && frames().length === 1);
      await page.setViewportSize({ width: 424, height: 200 });
      await page.evaluate(() => window.changeLocale("en-US"));
      await page.getByRole("button", { name: "Stop task" }).waitFor();
      await speak();
      send({ type: "input_audio_buffer.speech_started", item_id: "a" });
      const call = {
        type: "response.function_call_arguments.done",
        name: "forward_voice",
        arguments: JSON.stringify({ words: "Press the blue button" }),
        call_id: "call1",
      };
      send(call);
      send({ type: "response.done", response: { status: "completed" } });
      send({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "old",
        transcript: "old",
      });
      send({
        type: "conversation.item.input_audio_transcription.completed",
        item_id: "a",
        transcript: "Press the blue button.",
      });
      send(call);
      await page.waitForFunction(() => stats.clicks === 1);
      assert.equal(await target.title(), "Pressed 1");
      await wait(() => messages.some((m) => m.type === "response.create"));
      assert.deepEqual(
        JSON.parse(messages.find((m) => m.item?.type === "function_call_output").item.output),
        { accepted: true },
      );
      assert.match(await page.evaluate(() => stats.sent[0].t), /Live voice instruction/u);
      send({ type: "response.output_audio_transcript.delta", delta: "已提交" });
      await id("reply").getByText("已提交").waitFor();
      await page.evaluate(() => window.changeLocale("zh-CN"));
      await page.getByRole("button", { name: "急停任务" }).waitFor();
      await shot("active-zh");
      await page.evaluate(() => window.changeLocale("en-US"));
      await page.getByRole("button", { name: "Stop task" }).waitFor();
      const visible = (el) => {
        const b = el.getBoundingClientRect();
        return b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth && b.left >= 0;
      };
      assert.ok(await id("stop").evaluate(visible));
      assert.ok(await id("reply").evaluate(visible));
      assert.doesNotMatch(await id("panel").innerText(), /chat\.live\./);
      await shot("active-en");
      await page.evaluate(() => window.hotkey(window.stopToken));
      await id("mode").waitFor();
      await wait(() => peer.readyState === WebSocket.CLOSED);
      assert.deepEqual(
        await page.evaluate(() => [
          stats.sent.length,
          stats.asr,
          stats.tracks.every((t) => t.readyState === "ended"),
          window.packet,
        ]),
        [1, 0, true, null],
      );
      messages.length = 0;
      await page.setViewportSize({ width: 390, height: 400 });
      await open("gemini");
      await id("arm").click();
      await wait(() => messages[0]?.setup);
      assert.equal(messages[0].setup.tools[0].functionDeclarations[0].name, "forward_voice");
      send({ setupComplete: {} });
      await wait(() => mic().length > 1);
      await speak();
      send({ serverContent: { inputTranscription: { text: "Press the blue button." } } });
      send({
        toolCall: {
          functionCalls: [
            { name: "forward_voice", id: "gemini-2", args: { words: "Press the blue button" } },
          ],
        },
      });
      await wait(() => messages.some((m) => m.toolResponse));
      assert.equal(
        messages.find((m) => m.toolResponse).toolResponse.functionResponses[0].response.accepted,
        true,
      );
      assert.equal(await target.title(), "Pressed 2");
      send({ serverContent: { turnComplete: true } });
      // 旧版会在调用次数达到上限后断开。无新语音的调用逐条拒绝，重放过的 id 仍然忽略。
      const ids = [...Array.from({ length: 41 }, (_, i) => "old-" + i), "gemini-2", "last"];
      send({
        toolCall: {
          functionCalls: ids.map((id) => ({
            name: "forward_voice",
            id,
            args: { words: "Press the blue button" },
          })),
        },
      });
      const replies = () => messages.flatMap((m) => m.toolResponse?.functionResponses ?? []);
      await wait(() => replies().at(-1)?.id === "last");
      assert.equal(replies().length, 43);
      assert.ok(
        replies()
          .slice(1)
          .every((r) => !r.response.accepted),
      );
      assert.equal(await target.title(), "Pressed 2");
      peer.terminate();
      await id("mode").waitFor();
      assert.match(await id("panel").innerText(), /Stream unavailable/);
      assert.deepEqual(
        await page.evaluate(() => [
          stats.sent.length,
          stats.asr,
          stats.tracks.every((t) => t.readyState === "ended"),
        ]),
        [2, 0, true],
      );
      assert.deepEqual(errors, []);
    } finally {
      bridge?.close();
      for (const ws of server.clients) ws.terminate();
      server.close();
      await browser.close();
    }
  },
);
