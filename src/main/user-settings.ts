import { unwatchFile, watchFile } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { app, BrowserWindow, ipcMain, type IpcMainInvokeEvent } from "electron";
import defaults from "../../defaults/config.json";
import { IpcChannel, type UserLuaConfig } from "../shared/ipc";

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readText(file: string): Promise<string | null> {
  try {
    // A config path may be a symlink to a dotfile, but it must resolve to a regular file.
    if (!(await stat(file)).isFile()) throw new Error(`${path.basename(file)} is not a file.`);
    return await readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function luaModules(root: string, relative = ""): Promise<UserLuaConfig["modules"]> {
  const directory = path.join(root, relative);
  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const modules: UserLuaConfig["modules"] = [];
  for (const entry of entries) {
    const child = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      modules.push(...(await luaModules(root, child)));
    } else if (entry.name.endsWith(".lua") && (entry.isFile() || entry.isSymbolicLink())) {
      const source = await readText(path.join(directory, entry.name));
      if (source !== null) modules.push({ path: child, source });
    }
  }
  return modules;
}

export function registerUserSettingsIpc(
  isTrusted: (event: IpcMainInvokeEvent) => boolean,
  isRendererUrl: (url: string) => boolean,
): void {
  const xdg = process.env["XDG_CONFIG_HOME"];
  const directory = path.join(
    xdg && path.isAbsolute(xdg) ? xdg : path.join(homedir(), ".config"),
    "pollux",
  );
  const themePath = path.join(directory, "theme.css");

  ipcMain.handle(IpcChannel.readUserLua, async (event): Promise<UserLuaConfig | null> => {
    if (!isTrusted(event)) throw new Error("Unauthorized user configuration request.");
    const init = await readText(path.join(directory, "init.lua"));
    if (init === null) return null;
    return { init, modules: await luaModules(path.join(directory, "lua")) };
  });
  ipcMain.handle(IpcChannel.readUserTheme, async (event) => {
    if (!isTrusted(event)) throw new Error("Unauthorized theme request.");
    return readText(themePath);
  });

  const changed = () => {
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      if (!webContents.isDestroyed() && isRendererUrl(webContents.getURL())) {
        webContents.send(IpcChannel.userThemeChanged);
      }
    }
  };
  // Track the path instead of an inode so creating, replacing, and removing a theme all reload.
  watchFile(
    themePath,
    { interval: defaults["theme.watch_interval_ms"], persistent: false },
    changed,
  );
  app.once("will-quit", () => unwatchFile(themePath, changed));
}
