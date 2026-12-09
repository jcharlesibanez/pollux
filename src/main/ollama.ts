import defaults from "../../defaults/config.json";
import type { EditRequest } from "../core/voice-provider";
import { editPrompt, editSchema } from "../llm/edit";
import { localJson } from "./local-http";

export async function proposeEdit(request: EditRequest, cancel: AbortSignal): Promise<string> {
  const port = Number(process.env["POLLUX_OLLAMA_PORT"] ?? defaults["edit.ollama.port"]);
  const model = process.env["POLLUX_OLLAMA_MODEL"] || defaults["edit.ollama.model"];
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("POLLUX_OLLAMA_PORT must be a valid local port.");
  }
  if (!/^[\w.-]+:[\w.-]+$/.test(model) || /:cloud$|-cloud$/i.test(model)) {
    throw new Error("POLLUX_OLLAMA_MODEL must name a local model and tag.");
  }
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(defaults["edit.ollama.timeout_ms"])]);
  const responseLimit = defaults["edit.response_chars"] * 4;
  const { value: list } = await localJson(port, "/api/tags", signal, responseLimit).catch(() => {
    cancel.throwIfAborted();
    throw new Error("Could not reach the local Ollama server.");
  });
  // A loopback Ollama server can also expose remote models. Require a locally installed model.
  if (
    !list ||
    typeof list !== "object" ||
    !("models" in list) ||
    !Array.isArray(list.models) ||
    !(list.models as unknown[]).some(
      (entry) =>
        entry &&
        typeof entry === "object" &&
        "name" in entry &&
        entry.name === model &&
        !("remote_model" in entry && entry.remote_model) &&
        !("remote_host" in entry && entry.remote_host),
    )
  ) {
    throw new Error(`Install the local Ollama model "${model}" before recording an edit.`);
  }

  try {
    const { value } = await localJson(port, "/api/generate", signal, responseLimit, {
      contentType: "application/json",
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        format: editSchema,
        options: { num_predict: defaults["edit.ollama.max_output_tokens"] },
        prompt: editPrompt(request),
      }),
    });
    if (
      !value ||
      typeof value !== "object" ||
      !("response" in value) ||
      typeof value.response !== "string" ||
      !("done" in value) ||
      value.done !== true
    ) {
      throw new Error("Incomplete generation.");
    }
    return value.response;
  } catch {
    cancel.throwIfAborted();
    throw new Error("Ollama could not generate a local edit.");
  }
}
