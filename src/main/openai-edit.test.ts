import { describe, expect, it, vi } from "vitest";
import type { EditRequest } from "../core/voice-provider";
import { proposeOpenAIEdit } from "./openai-edit";

const request: EditRequest = {
  instruction: "Enable the flag",
  context: {
    file: "example.ts",
    language: "typescript",
    startLine: 4,
    endLine: 4,
    lines: ["const flag = false;"],
    symbols: ["flag"],
  },
};
const fixtureKey = "sk-fixture";

describe("OpenAI edit provider", () => {
  it("sends only the edit request to the fixed Responses endpoint with storage disabled", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        status: "completed",
        output: [
          { type: "reasoning", summary: [] },
          {
            type: "message",
            role: "assistant",
            content: [{ type: "output_text", text: '{"edits":[]}' }],
          },
        ],
      }),
    );
    await expect(
      proposeOpenAIEdit(request, fixtureKey, new AbortController().signal, send),
    ).resolves.toBe('{"edits":[]}');
    const [url, options] = send.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: { Authorization: `Bearer ${fixtureKey}` },
    });
    if (typeof options?.body !== "string") throw new Error("Expected a JSON request body.");
    const body = JSON.parse(options.body) as { input: string };
    expect(body).toMatchObject({
      store: false,
      text: { format: { type: "json_schema", strict: true } },
    });
    expect(JSON.parse(body.input.split("\n").at(-1)!)).toEqual({
      instruction: request.instruction,
      ...request.context,
    });
  });

  it("omits provider response details on error and never sends an already canceled job", async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ error: "sensitive detail" }, { status: 401 }));
    await expect(
      proposeOpenAIEdit(request, fixtureKey, new AbortController().signal, send),
    ).rejects.toThrow(/^OpenAI rejected the API key or model access\.$/);
    const cancel = new AbortController();
    cancel.abort();
    await expect(proposeOpenAIEdit(request, fixtureKey, cancel.signal, send)).rejects.toMatchObject(
      { name: "AbortError" },
    );
    expect(send).toHaveBeenCalledOnce();
  });
});
