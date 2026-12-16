import type { GuidanceStreamRequest, IPlatformService } from "@zcode/shared";
import { sampleWindow } from "./liveCapture.js";
import { voiceStop } from "./liveGuidance.js";
import { LiveProtocol, pcm16, VoiceTurn } from "./liveStreamProtocol.js";

type Events = {
  ready: () => void;
  input: (text: string) => void;
  output: (text: string) => void;
  route: () => string | null;
  submit: (words: string, route: string) => Promise<boolean>;
  finish: (reason: string) => void;
  skipped: () => void;
};

function playback(signal: AbortSignal) {
  const ctx = new AudioContext({ sampleRate: 24000 });
  const playing = new Set<AudioBufferSourceNode>();
  let next = 0;
  const clear = () => {
    for (const source of playing) {
      source.stop();
      source.disconnect();
    }
    playing.clear();
    next = 0;
  };
  signal.addEventListener(
    "abort",
    () => {
      clear();
      void ctx.close();
    },
    { once: true },
  );
  return {
    clear,
    resume: () => ctx.resume(),
    play(data: string) {
      const bytes = atob(data);
      if (
        !bytes.length ||
        bytes.length % 2 !== 0 ||
        bytes.length > 480000 ||
        next - ctx.currentTime > 12
      )
        throw Error("audio");
      const buffer = ctx.createBuffer(1, bytes.length / 2, 24000);
      const out = buffer.getChannelData(0);
      for (let i = 0; i < out.length; i++) {
        const value = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8);
        out[i] = (value > 32767 ? value - 65536 : value) / 32768;
      }
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      playing.add(source);
      source.onended = () => {
        playing.delete(source);
        source.disconnect();
      };
      source.connect(ctx.destination);
      next = Math.max(ctx.currentTime, next);
      source.start(next);
      next += buffer.duration;
    },
  };
}

export function startLiveStream(
  platform: IPlatformService,
  request: GuidanceStreamRequest,
  execute: boolean,
  video: HTMLVideoElement,
  signal: AbortSignal,
  events: Events,
) {
  const { id, model, provider } = request;
  const protocol = new LiveProtocol(provider);
  const speaker = playback(signal);
  const turn = new VoiceTurn();
  const fail = () => {
    if (!signal.aborted) events.finish("chat.live.disconnected");
  };
  const send = (data: object) => {
    if (!signal.aborted) platform.sendGuidanceStream?.({ id, data: JSON.stringify(data) });
  };
  let ready = false;
  let last: Uint8Array | null = null;
  const frame = () => {
    if (signal.aborted || !ready) return;
    try {
      const update = sampleWindow(video, last);
      if (update) {
        protocol.frame(update.data).forEach(send);
        last = update.grid;
      }
    } catch {
      fail();
    }
  };
  let frameTimer = 0;
  const timeout = window.setTimeout(fail, 18000);
  let input = "",
    output = "",
    item = "";
  let route: string | null = null;
  let nextOutput = true;
  let voiced = 0,
    quiet = 0,
    count = 0;
  let pending: { id: string; words: string } | null = null;
  let submitting = false;
  let responseDone = false;
  let inputFinal = false;
  const calls = new Set<string>();
  let generation = 0;
  // OpenAI 的独立转写可能晚于工具事件，等输入转写和 response.done 两者到齐才回复。
  const resolve = () => {
    if (!pending || signal.aborted) return;
    if (provider === "openai" && (!responseDone || !inputFinal)) return;
    const call = pending;
    pending = null;
    const ack = (accepted: boolean) => {
      if (!signal.aborted) {
        if (!accepted) events.skipped();
        protocol.result(call.id, accepted).forEach(send);
      }
    };
    if (
      !turn.accept(call.id, call.words, input) ||
      !route ||
      route !== events.route() ||
      submitting
    ) {
      ack(false);
      return;
    }
    submitting = true;
    const current = generation;
    void events
      .submit(input, route)
      .then((accepted) => {
        if (current === generation) ack(accepted);
      })
      .catch(fail)
      .finally(() => {
        submitting = false;
      });
  };
  const unsubscribe = platform.onGuidanceStream?.((packet) => {
    if (packet.id !== id || signal.aborted) return;
    try {
      if (packet.type === "closed") return fail();
      if (packet.type === "open") return send(protocol.setup(model, execute));
      if (packet.type !== "message") return;
      for (const event of protocol.read(JSON.parse(packet.data))) {
        if (signal.aborted) return;
        if (event.type === "error") return fail();
        if (event.type === "ready" && !ready) {
          ready = true;
          window.clearTimeout(timeout);
          events.ready();
          frame();
          if (!signal.aborted) frameTimer = window.setInterval(frame, 1000);
          continue;
        }
        if (!ready) continue;
        switch (event.type) {
          case "interrupt":
            speaker.clear();
            nextOutput = true;
            break;
          case "cancel":
            pending = null;
            generation++;
            break;
          case "speech":
            item = event.item;
            break;
          case "audio":
            speaker.play(event.data);
            break;
          case "output":
            output = ((nextOutput ? "" : output) + event.data).slice(-1200);
            events.output(output);
            nextOutput = false;
            break;
          case "input":
            if (typeof event.data !== "string") return fail();
            if (provider === "openai" && (!item || event.item !== item)) break;
            inputFinal = provider === "openai" && !event.partial;
            input = inputFinal ? event.data : input + event.data;
            if (input.length > 2000) return fail();
            events.input(input);
            if (!event.partial && voiceStop(input)) return events.finish("chat.live.stopped");
            resolve();
            break;
          case "call":
            if (
              !execute ||
              !event.id ||
              typeof event.id !== "string" ||
              typeof event.words !== "string" ||
              calls.size >= 40
            )
              return fail();
            if (calls.has(event.id)) break;
            calls.add(event.id);
            if (pending) return fail();
            pending = event;
            resolve();
            break;
          case "done":
            responseDone = true;
            nextOutput = true;
            resolve();
            if (!pending) turn.end();
            if (count >= 20) events.finish("chat.live.limit");
            break;
        }
      }
    } catch {
      fail();
    }
  });
  signal.addEventListener(
    "abort",
    () => {
      window.clearInterval(frameTimer);
      window.clearTimeout(timeout);
      unsubscribe?.();
    },
    { once: true },
  );
  if (!platform.openGuidanceStream || !platform.sendGuidanceStream || !unsubscribe)
    throw Error("unsupported");
  void speaker.resume().catch(fail);
  void platform
    .openGuidanceStream(request)
    .then((ok) => {
      if (!ok) fail();
    })
    .catch(fail);
  return (block: Float32Array) => {
    if (!ready || signal.aborted) return;
    let power = 0;
    for (const v of block) power += v * v;
    if (power > block.length * 0.012 ** 2) {
      if (voiced === 0) {
        if (count >= 20) return events.finish("chat.live.limit");
        generation++;
        turn.end();
        pending = null;
        input = "";
        item = "";
        responseDone = false;
        inputFinal = false;
        route = submitting ? null : events.route();
      }
      if (++voiced === 3) {
        count++;
        turn.start();
      }
      quiet = 0;
    } else if (voiced && ++quiet >= (provider === "openai" ? 11 : 8)) voiced = 0;
    send(protocol.audio(pcm16(block)));
  };
}
