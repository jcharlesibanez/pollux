import { spokenPath } from "../../core/spoken-path";

export interface ControlLabel {
  label: string;
  aliases?: string[];
  exact?: boolean;
}

const filler = new Set([
  "a",
  "an",
  "the",
  "my",
  "your",
  "me",
  "this",
  "please",
  "button",
  "on",
  "to",
  "at",
  "it",
  "click",
  "press",
  "hit",
  "could",
  "would",
  "can",
  "you",
  "want",
  "like",
  "i",
  "we",
  "lets",
  "im",
  "id",
  "need",
  "just",
  "now",
]);
const concepts = [
  [
    "open",
    "show",
    "view",
    "visit",
    "enter",
    "reveal",
    "expand",
    "browse",
    "navigate",
    "access",
    "select",
    "choose",
  ],
  ["folder", "directory", "project", "workspace"],
  ["start", "enable", "begin", "activate"],
  ["stop", "disable", "pause", "deactivate"],
  ["calibrate", "calibration", "recalibrate", "setup", "align"],
  ["gaze", "eye", "eyes", "tracking", "camera"],
  ["previous", "back", "prior"],
  ["next", "forward", "following"],
  ["finish", "done", "complete", "finished"],
  ["discard", "delete", "remove", "throw"],
  ["save", "keep", "export"],
  ["record", "recording", "capture"],
  ["cancel", "dismiss", "close", "exit"],
];
const vocabulary = new Map(
  concepts.flatMap(([canonical, ...words]) =>
    canonical ? words.map((word) => [word, canonical] as const) : [],
  ),
);

function tokens(phrase: string): string[] {
  const clean = phrase
    .toLowerCase()
    .replace(/\b([\p{L}\p{N}]+)(?:\s+\1){2,}\b/gu, "$1")
    .replace(/\b(?:go|take me|switch|jump) to\b|\b(?:pull up|bring up|have a look at)\b/gu, "open")
    .replace(/\b(folder|directory) (?:chooser|picker|browser)\b/gu, "$1")
    .replace(/\bturn (on|off)\b/gu, (_phrase, turn: string) =>
      turn === "on" ? "enable" : "disable",
    )
    .replace(/\b(?:set up|set-up)\b/gu, "setup")
    .replace(/[’']/gu, "");
  return (spokenPath(clean).match(/\.?[\p{L}\p{N}]+/gu) ?? []).filter((word) => !filler.has(word));
}

function score(query: string[], phrase: string): number {
  const words = tokens(phrase);
  if (words.join(" ") === query.join(" ")) return 1;
  const remaining = [...words];
  let matches = 0;
  for (const word of query) {
    const literal = remaining.indexOf(word);
    const concept = vocabulary.get(word) ?? word;
    const similar =
      literal === -1
        ? remaining.findIndex((token) => (vocabulary.get(token) ?? token) === concept)
        : literal;
    const index =
      similar === -1
        ? remaining.findIndex((token) => token.replace(/^\./u, "") === word.replace(/^\./u, ""))
        : similar;
    if (index === -1) return 0;
    remaining.splice(index, 1);
    matches += literal !== -1 ? 1 : similar !== -1 ? 0.9 : 0.75;
  }
  return (matches / query.length) * (0.65 + (0.35 * query.length) / words.length);
}

export function rankControls<T extends ControlLabel>(
  phrase: string,
  candidates: readonly T[],
  minimum: number,
  margin: number,
): T[] {
  if (
    /\b(?:don't|don’t|do not|never)\b|^(?:why|what|where|who|how|when|did|does|is|are)\s/iu.test(
      phrase,
    )
  )
    return [];
  const query = tokens(phrase);
  if (!query.length) return [];
  const ranked = candidates
    .flatMap((candidate) => {
      const points = Math.max(
        ...[candidate.label, ...(candidate.aliases ?? [])].map((label) => score(query, label)),
      );
      return points >= (candidate.exact ? 1 : minimum) ? [{ candidate, points }] : [];
    })
    .sort((a, b) => b.points - a.points);
  const top = ranked[0]?.points;
  return top === undefined
    ? []
    : ranked
        .filter(({ points }) => top - points < margin || top === points)
        .map(({ candidate }) => candidate);
}
