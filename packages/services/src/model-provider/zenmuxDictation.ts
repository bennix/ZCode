import { createServiceLogger } from "../logger/serviceLogger.js";
import { isComposerWave, ZENMUX_BASE_URL, ZENMUX_APPLICATION_HEADERS } from "@zcode/shared";

export type DictationResult =
  | { text: string }
  | { error: "key" | "invalid" | "access" | "network" | "empty" | "quota" };
export async function transcribeZenMux(
  data: string,
  key: string | null | undefined,
  send: typeof fetch,
): Promise<DictationResult> {
  if (!key?.trim()) return { error: "key" };
  if (!isComposerWave(data, 61)) return { error: "invalid" };
  try {
    const response = await send(ZENMUX_BASE_URL + "/audio/transcriptions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(45000),
      headers: {
        ...ZENMUX_APPLICATION_HEADERS,
        Authorization: "Bearer " + key.trim(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "qwen/qwen-audio-3.1-asr-flash",
        input_audio: { data, format: "wav" },
      }),
    });
    if (!response.ok) {
      createServiceLogger("zenmuxDictation").warn("Transcription rejected", {
        status: response.status,
      });
      await response.body?.cancel();
      return {
        error:
          response.status === 401 || response.status === 403
            ? "access"
            : response.status === 429 || response.status === 402
              ? "quota"
              : "network",
      };
    }
    const body: unknown = await response.json();
    if (!body || typeof body !== "object" || !("text" in body) || typeof body.text !== "string")
      return { error: "network" };
    const text = body.text.trim();
    return text ? { text } : { error: "empty" };
  } catch (error) {
    createServiceLogger("zenmuxDictation").warn("Transcription failed", {
      name: error instanceof Error ? error.name : "unknown",
      code:
        error instanceof Error && error.cause instanceof Error && "code" in error.cause
          ? String(error.cause.code)
          : "unknown",
    });
    return { error: "network" };
  }
}
