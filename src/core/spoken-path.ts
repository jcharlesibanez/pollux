/** Normalizes common ways of speaking filesystem punctuation and letter sequences. */
export function spokenPath(text: string): string {
  return text
    .trim()
    .replace(/^["“'‘](.*)["”'’]$/u, "$1")
    .replace(/\b(?:forward )?slash\b/giu, "/")
    .replace(/\b(?:dot|period)\b/giu, ".")
    .replace(/\b(?:underscore|under score)\b/giu, "_")
    .replace(/\b(?:dash|hyphen)\b/giu, "-")
    .replace(/^tilde(?=\s*\/)/iu, "~")
    .replace(/\b(?:[a-z]\s+)+[a-z]\b/giu, (letters) => letters.replace(/\s+/gu, ""))
    .replace(/\s*([/._-])\s*/gu, "$1");
}

function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_.'’-]+/gu, "");
}

export function spokenNameRank(query: string, name: string, file = false): number {
  if (name === query) return 0;
  if (name.normalize("NFKC").toLowerCase() === query.normalize("NFKC").toLowerCase()) return 1;
  const spoken = spokenPath(query);
  if (name === spoken) return 2;
  if (nameKey(name) === nameKey(spoken))
    return name.startsWith(".") === spoken.startsWith(".") ? 3 : 4;
  const ext = name.lastIndexOf(".");
  if (file && ext > 0 && nameKey(name.slice(0, ext)) === nameKey(spoken)) return 5;
  return Infinity;
}

/** Keep ties so callers can ask for a more specific path. */
export function bestSpokenNames<T>(
  query: string,
  entries: Iterable<T>,
  nameOf: (entry: T) => string,
  file = false,
): T[] {
  let rank = Infinity;
  let best: T[] = [];
  for (const entry of entries) {
    const next = spokenNameRank(query, nameOf(entry), file);
    if (next > rank || !Number.isFinite(next)) continue;
    if (next < rank) {
      best = [];
      rank = next;
    }
    best.push(entry);
  }
  return best;
}
