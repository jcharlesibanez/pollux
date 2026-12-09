import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseEnv } from "node:util";
import { app, safeStorage } from "electron";

export function createCloudKeyStore() {
  let importPath = process.env["POLLUX_OPENAI_KEY_FILE"];
  const keyPath = path.join(app.getPath("userData"), "openai-key.enc");

  async function store(key: string, signal: AbortSignal): Promise<void> {
    const encrypted = await safeStorage.encryptStringAsync(key);
    signal.throwIfAborted();
    const staged = `${keyPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(staged, encrypted, { flag: "wx", mode: 0o600 });
      signal.throwIfAborted();
      await rename(staged, keyPath);
    } finally {
      await rm(staged, { force: true });
    }
  }

  return {
    configured: () => Boolean(importPath || existsSync(keyPath)),
    async unlock(signal: AbortSignal): Promise<string> {
      if (
        (process.platform === "linux" &&
          ["basic_text", "unknown"].includes(safeStorage.getSelectedStorageBackend())) ||
        !(await safeStorage.isAsyncEncryptionAvailable())
      ) {
        throw new Error("Cloud edits require an available system keyring to protect the API key.");
      }
      signal.throwIfAborted();
      try {
        if (importPath) {
          const key = parseEnv(await readFile(importPath, "utf8"))["OPENAI_API_KEY"]?.trim();
          if (!key || !/^sk-[\w-]+$/.test(key)) throw new Error("Invalid key.");
          await store(key, signal);
          importPath = undefined;
          return key;
        }
        const { result } = await safeStorage.decryptStringAsync(await readFile(keyPath));
        return result;
      } catch {
        signal.throwIfAborted();
        throw new Error("Could not load the OpenAI key. Check the key file and system keyring.");
      }
    },
  };
}
