// Electron prefixes errors that cross IPC with the channel name; users only need the cause.
const ipcPrefix = /^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/;

export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(ipcPrefix, "");
}
