import { ZENMUX_BASE_URL } from "@zcode/shared";
import { randomUUID } from "node:crypto";

type ProviderFetch = typeof globalThis.fetch;

export function createOpenAIResponsesJsonCompatFetch(baseFetch: ProviderFetch): ProviderFetch {
  return async (input, init) => {
    const response = await baseFetch(input, adaptAstraAudio(input, init));
    if (!response.ok || isEventStream(response)) {
      return response;
    }

    const body = await parseJsonObject(response);
    if (!body) {
      return response;
    }

    const normalized = normalizeOpenAIResponsesJson(body);
    if (!normalized) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");

    return new Response(JSON.stringify(normalized), {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  };
}

function normalizeOpenAIResponsesJson(value: unknown): Record<string, unknown> | undefined {
  const response = asRecord(value);
  if (!response || !Array.isArray(response.output)) {
    return undefined;
  }

  const responseId =
    typeof response.id === "string" && response.id.length > 0 ? response.id : undefined;
  let changed = false;
  const output = response.output.map((item) => {
    const message = asRecord(item);
    if (message?.type !== "message") {
      return item;
    }

    let normalizedMessage = message;
    if (message.id === undefined && responseId) {
      // 部分 Responses-compatible 服务在非流式 compact 响应里省略
      // message.id，AI SDK 会在读取正文前拒绝整个 HTTP 200 响应。
      normalizedMessage = {
        ...normalizedMessage,
        id: `msg_${randomUUID()}`,
      };
      changed = true;
    }

    if (!Array.isArray(message.content)) {
      return normalizedMessage;
    }

    let contentChanged = false;
    const content = message.content.map((itemContent) => {
      const outputText = asRecord(itemContent);
      if (outputText?.type !== "output_text" || outputText.annotations !== undefined) {
        return itemContent;
      }

      contentChanged = true;
      return { ...outputText, annotations: [] };
    });

    if (!contentChanged) {
      return normalizedMessage;
    }

    changed = true;
    return { ...normalizedMessage, content };
  });

  return changed ? { ...response, output } : undefined;
}

function isEventStream(response: Response): boolean {
  return response.headers.get("content-type")?.toLowerCase().includes("event-stream") === true;
}

async function parseJsonObject(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    return asRecord(JSON.parse(await response.clone().text()));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}

// 实测 ZenMux Responses 拒绝通用 input_file 音频及嵌套 input_audio.data。
// 仅改写本端点、模型和用户音轨，其他模型、工具结果与 PDF 保持原状。
function adaptAstraAudio(input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  const url = input instanceof Request ? input.url : String(input);
  if (
    url !== ZENMUX_BASE_URL + "/responses" ||
    typeof init?.body !== "string" ||
    !init.body.includes("data:audio/wav;base64,")
  )
    return init;
  const body = asRecord(JSON.parse(init.body));
  if (body?.model !== "openai/gpt-6.3-astra" || !Array.isArray(body.input)) return init;
  for (const entry of body.input) {
    const message = asRecord(entry);
    if (message?.role !== "user" || !Array.isArray(message.content)) continue;
    message.content = message.content.map((part: unknown) => {
      const file = asRecord(part);
      return file?.type === "input_file" &&
        typeof file.file_data === "string" &&
        file.file_data.startsWith("data:audio/wav;base64,")
        ? { type: "input_audio", audio_url: file.file_data }
        : part;
    });
  }
  return { ...init, body: JSON.stringify(body) };
}
