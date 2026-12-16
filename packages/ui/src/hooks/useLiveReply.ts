import { useLayoutEffect, useState } from "react";
import type { ConversationSnapshot } from "@zcode/shared/zcode-protocol-v4";
import type { Run } from "./deliverVoice.js";
import { completedReply } from "@/lib/liveChannels.js";

export function useLiveReply(
  run: { current: Run | null },
  snapshot: ConversationSnapshot | null,
  locale: string,
  armed: boolean,
) {
  const [read, setRead] = useState(false);
  const [command, setCommand] = useState("");
  const [reading, setReading] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const text = armed && command ? completedReply(snapshot?.rows.window ?? [], command) : "";
  useLayoutEffect(() => {
    if (!armed) {
      setCommand("");
      setUnavailable(false);
    }
  }, [armed]);
  useLayoutEffect(() => {
    const owner = run.current;
    if (
      !owner ||
      !read ||
      !text ||
      owner.abort.signal.aborted ||
      owner.stream ||
      owner.spoken === command ||
      owner.busy ||
      owner.phrases.speaking
    )
      return;
    owner.spoken = command;
    const synth = window.speechSynthesis;
    const local = synth
      ?.getVoices()
      .filter((v) => v.localService && v.lang.split(/[-_]/u)[0] === locale.split("-")[0]);
    const voice = local?.find((v) => v.lang === locale) ?? local?.[0];
    if (!voice) {
      setUnavailable(true);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text.slice(0, 240));
    utterance.voice = voice;
    utterance.lang = voice.lang;
    const done = () => {
      utterance.onend = null;
      utterance.onerror = null;
      owner.reading = false;
      setReading(false);
    };
    const cancel = () => {
      if (owner.reading) {
        done();
        synth.cancel();
      }
    };
    owner.abort.signal.addEventListener("abort", cancel, { once: true });
    utterance.onend = done;
    utterance.onerror = () => {
      done();
      setUnavailable(true);
    };
    owner.reading = true;
    setReading(true);
    try {
      synth.speak(utterance);
    } catch {
      done();
      setUnavailable(true);
    }
    return () => {
      owner.abort.signal.removeEventListener("abort", cancel);
      cancel();
    };
  }, [text, read, command, locale, run]);
  return { command, text, reading, unavailable, read, setRead, setCommand };
}
