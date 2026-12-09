export type VoiceCommand =
  | { kind: "folder"; name?: string }
  | { kind: "file"; name: string }
  | { kind: "enter"; name: string }
  | { kind: "picker"; targetId: "folder:open" | "folder:parent" | "folder:cancel" }
  | { kind: "pause" };

const chain =
  /\s*(?:(?:[,;.]\s*|\s+)(?:and\s+)?then\s+|(?:[,;]\s*|\s+)and\s+(?=(?:open|go|enter|cancel|choose|select|pause|stop)\b)|[,;]\s*(?=(?:open|go to|enter)\b))/iu;

function commandFromClause(clause: string): VoiceCommand | null {
  const text = clause.replace(/^(?:please\s+|(?:can|could|would) you\s+)/iu, "");
  if (/^(?:pause|stop) listening$/iu.test(text)) return { kind: "pause" };
  if (/^(?:open|select|choose) this folder$/iu.test(text))
    return { kind: "picker", targetId: "folder:open" };
  if (/^(?:parent folder|go up(?: (?:one |a )?folder)?)$/iu.test(text))
    return { kind: "picker", targetId: "folder:parent" };
  if (/^(?:cancel(?: (?:the )?folder picker)?|close (?:the )?folder picker)$/iu.test(text))
    return { kind: "picker", targetId: "folder:cancel" };

  const folder =
    /^(?:open|choose) (?:the )?(?:folder|project|directory)(?:\s*[:,]?\s+(.+))?$/iu.exec(text);
  if (folder) return folder[1] ? { kind: "folder", name: folder[1] } : { kind: "folder" };
  const file = /^(?:open|go to) (?:the )?file\s*[:,]?\s+(.+)$/iu.exec(text);
  if (file?.[1]) return { kind: "file", name: file[1] };
  const enter = /^enter (?:the )?(?:folder\s+)?(.+)$/iu.exec(text);
  return enter?.[1] ? { kind: "enter", name: enter[1] } : null;
}

/** Parse the entire utterance before running any action. A bare pause is always available. */
export function parseVoiceCommands(transcript: string): VoiceCommand[] {
  const text = transcript
    .trim()
    .replace(/^(?:hey\s+)?pollux[,!]?\s+/iu, "")
    .replace(/^(?:and(?:\s+then)?|then)\s+/iu, "")
    .replace(/[.!?]+$/u, "")
    .replace(/\s+/gu, " ");
  const commands = text.split(chain).map(commandFromClause);
  if (
    commands.some((command) => !command) ||
    (commands.length > 1 && commands.some((command) => command?.kind === "pause"))
  ) {
    return [];
  }
  return commands.filter((command) => command !== null);
}
