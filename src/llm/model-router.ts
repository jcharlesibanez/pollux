import type { EditRequest } from "../core/voice-provider";

export type ModelRoute = "local" | "cloud";

export function initialEditRoute(
  { context, instruction }: EditRequest,
  cloudEnabled: boolean,
  localMaxLines: number,
  cloudTerms: readonly string[],
): ModelRoute {
  if (!cloudEnabled) return "local";
  if (context.lines.length > localMaxLines) return "cloud";
  const words = (text: string): string =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_]+/gu, " ")
      .trim();
  const normalized = ` ${words(instruction)} `;
  return cloudTerms.some((term) => {
    const phrase = words(term);
    return phrase && normalized.includes(` ${phrase} `);
  })
    ? "cloud"
    : "local";
}
