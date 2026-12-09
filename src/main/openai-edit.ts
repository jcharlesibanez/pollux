import defaults from "../../defaults/config.json";
import type { EditRequest } from "../core/voice-provider";
import { editPrompt, editSchema } from "../llm/edit";

async function readResponse(response: Awaited<ReturnType<typeof fetch>>): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > defaults["edit.response_chars"] * 4) {
        throw new Error("The cloud response exceeds the size limit.");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function responseText(value: unknown): string {
  if (
    !value ||
    typeof value !== "object" ||
    !("status" in value) ||
    value.status !== "completed" ||
    !("output" in value) ||
    !Array.isArray(value.output)
  ) {
    throw new Error("OpenAI did not return a complete edit.");
  }
  const text: string[] = [];
  for (const item of value.output as unknown[]) {
    if (
      !item ||
      typeof item !== "object" ||
      !("type" in item) ||
      item.type !== "message" ||
      !("role" in item) ||
      item.role !== "assistant" ||
      !("content" in item) ||
      !Array.isArray(item.content)
    )
      continue;
    for (const part of item.content as unknown[]) {
      if (!part || typeof part !== "object" || !("type" in part)) continue;
      if (part.type === "refusal") throw new Error("OpenAI declined to produce an edit.");
      if (part.type === "output_text" && "text" in part && typeof part.text === "string") {
        text.push(part.text);
      }
    }
  }
  if (text.length === 0) throw new Error("OpenAI returned no edit text.");
  return text.join("");
}

export async function proposeOpenAIEdit(
  request: EditRequest,
  key: string,
  cancel: AbortSignal,
  send: typeof fetch = fetch,
): Promise<string> {
  const model = process.env["POLLUX_OPENAI_MODEL"] || defaults["edit.cloud.model"];
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(defaults["edit.cloud.timeout_ms"])]);
  cancel.throwIfAborted();
  const response = await send("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    redirect: "error",
    signal,
    body: JSON.stringify({
      model,
      input: editPrompt(request),
      store: false,
      max_output_tokens: defaults["edit.cloud.max_output_tokens"],
      text: {
        format: { type: "json_schema", name: "pollux_edit", strict: true, schema: editSchema },
      },
    }),
  }).catch(() => {
    cancel.throwIfAborted();
    throw new Error("Could not reach OpenAI to generate an edit.");
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    if (response.status === 401 || response.status === 403) {
      throw new Error("OpenAI rejected the API key or model access.");
    }
    if (response.status === 429) throw new Error("OpenAI rate limit or quota reached.");
    throw new Error(`OpenAI could not generate an edit (HTTP ${response.status}).`);
  }
  const value = await readResponse(response).catch(() => {
    cancel.throwIfAborted();
    throw new Error("Could not read the OpenAI edit response.");
  });
  cancel.throwIfAborted();
  return responseText(value);
}
