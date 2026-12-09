export type VoiceCommand =
  | { kind: "folder"; name?: string }
  | { kind: "file"; name: string }
  | { kind: "enter"; name: string }
  | { kind: "picker"; targetId: "folder:open" | "folder:parent" | "folder:cancel" }
  | { kind: "pause" };

const navigation =
  /^(?:open(?: up)?|show(?: me)?|see|pull up|choose|select|go to|navigate to|take me to|switch to|jump to)\s+/iu;
const chain =
  /\s*(?:(?:[,;.]\s*|\s+)(?:and\s+)?then\s+|(?:[,;]\s*(?:and\s+)?|\s+and\s+)(?=(?:please\s+)?(?:open|show|see|pull|go|navigate|take|switch|jump|enter|cancel|choose|select|pause|stop)\b))/iu;

function navigationTarget(phrase: string): { kind: "folder" | "file"; name?: string } | null {
  const target = phrase.replace(/^the\s+/iu, "");
  const namedFirst = /^(.+?)\s+(folder|project|directory|file)$/iu.exec(target);
  const typedFirst =
    /^(folder|project|directory|file)(?:(?:\s+(?:named|called))?\s+|[,:]\s*)(.+)$/iu.exec(target);
  const type = typedFirst?.[1] ?? namedFirst?.[2];
  const name = typedFirst?.[2] ?? namedFirst?.[1];
  if (type && name) return { kind: type.toLowerCase() === "file" ? "file" : "folder", name };
  return /^(?:folder|project|directory)$/iu.test(target) ? { kind: "folder" } : null;
}

function commandFromClause(clause: string): VoiceCommand | null {
  const text = clause
    .trim()
    .replace(/^(?:please[, ]+|(?:can|could|would) you\s+|I (?:want|would like) to\s+)+/iu, "")
    .replace(/[, ]+please$/iu, "");
  if (/^(?:pause|stop) listening$/iu.test(text)) return { kind: "pause" };
  if (/^(?:open|select|choose) this (?:folder|directory|project)$/iu.test(text))
    return { kind: "picker", targetId: "folder:open" };
  if (/^(?:parent folder|go up(?: (?:one |a )?folder)?)$/iu.test(text))
    return { kind: "picker", targetId: "folder:parent" };
  if (/^(?:cancel(?: (?:the )?folder picker)?|close (?:the )?folder picker)$/iu.test(text))
    return { kind: "picker", targetId: "folder:cancel" };

  const enter = /^enter (?:the )?(.+)$/iu.exec(text)?.[1];
  if (enter) {
    const target = navigationTarget(enter);
    if (target?.kind === "file") return null;
    return { kind: "enter", name: target?.name ?? enter };
  }

  const request = navigation.exec(text);
  // A short noun phrase can be a request. Ignore questions and narration that mention a folder.
  if (
    !request &&
    /^(?:I|we|you|he|she|they|it|this|that|there|who|what|where|when|why|how|is|are|was|were|can|could|would|do|did|does|don't|never|delete|remove|rename|move|copy|close)\s/iu.test(
      text,
    )
  )
    return null;
  const target = navigationTarget(text.slice(request?.[0].length ?? 0));
  if (!target) return null;
  if (target.kind === "file") return target.name ? { kind: "file", name: target.name } : null;
  if (target.name) return { kind: "folder", name: target.name };
  return request ? { kind: "folder" } : null;
}

export function voiceSteps(transcript: string): string[] {
  return transcript
    .trim()
    .replace(/^(?:hey\s+)?pollux[,!]?\s+/iu, "")
    .replace(/^(?:and(?:\s+then)?|then)\s+/iu, "")
    .replace(/[.!?]+$/u, "")
    .replace(/\s+/gu, " ")
    .split(chain);
}

/** Named path navigation complements the controls that are present on screen. */
export function parseVoiceCommands(transcript: string): VoiceCommand[] {
  const commands = voiceSteps(transcript).map(commandFromClause);
  if (
    commands.some((command) => !command) ||
    (commands.length > 1 && commands.some((command) => command?.kind === "pause"))
  ) {
    return [];
  }
  return commands.filter((command) => command !== null);
}
