import { opendir, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import defaults from "../../defaults/config.json";
import { bestSpokenNames, spokenNameRank, spokenPath } from "../core/spoken-path";
import { joinWorkspacePath, resolveInWorkspace } from "./workspace-paths";

const excluded = new Set(defaults["voice.commands.search_exclude"]);

export function voicePathArgument(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") || value.length > 4096) {
    throw new TypeError("Expected a folder or file name.");
  }
  return value.trim();
}

async function existingPath(file: string, kind: "file" | "directory"): Promise<string | null> {
  try {
    const resolved = await realpath(file);
    const metadata = await stat(resolved);
    return (kind === "file" ? metadata.isFile() : metadata.isDirectory()) ? resolved : null;
  } catch {
    return null;
  }
}

async function matchingPath(
  base: string,
  name: string,
  kind: "file" | "directory",
): Promise<string | null> {
  if (kind === "directory" && (name === "." || name === "..")) return path.join(base, name);
  const file = kind === "file";
  const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
  const candidates = entries.filter(
    (entry) => entry.isSymbolicLink() || (file ? entry.isFile() : entry.isDirectory()),
  );
  const matches = bestSpokenNames(name, candidates, ({ name }) => name, file);
  if (matches.length > 1)
    throw new Error(`More than one ${file ? "file" : "folder"} matches. Say a more specific path.`);
  const match = matches[0];
  if (!match) return null;
  const destination = path.join(base, match.name);
  return !match.isSymbolicLink() || (await existingPath(destination, kind)) ? destination : null;
}

async function matchingRelativePath(
  base: string,
  relative: string,
  kind: "file" | "directory",
): Promise<string | null> {
  const parts = relative.split("/").filter(Boolean);
  let destination = base;
  for (const [index, name] of parts.entries()) {
    const componentKind = index === parts.length - 1 ? kind : "directory";
    const next = await matchingPath(destination, name, componentKind);
    if (!next) return null;
    if (kind === "file") {
      const resolved = await existingPath(next, componentKind);
      if (!resolved || !inside(base, resolved)) return null;
    }
    destination = next;
  }
  return destination;
}

async function listedFolders(base: string): Promise<string[]> {
  const entries = await readdir(base, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => path.join(base, entry.name));
}

async function matchFolderName(name: string, candidates: Iterable<string>): Promise<string | null> {
  const possible = [...new Set(candidates)].filter((candidate) =>
    Number.isFinite(spokenNameRank(name, path.basename(candidate))),
  );
  const folders = await Promise.all(
    possible.map(async (candidate) => ({
      candidate,
      resolved: await existingPath(candidate, "directory"),
    })),
  );
  const matches = bestSpokenNames(
    name,
    folders.filter(({ resolved }) => resolved !== null),
    ({ candidate }) => path.basename(candidate),
  );
  const destinations = new Set(matches.flatMap(({ resolved }) => (resolved ? [resolved] : [])));
  if (destinations.size > 1)
    throw new Error("More than one folder matches. Say its path or open the folder picker.");
  return destinations.values().next().value ?? null;
}

export async function findNamedFolder(
  name: string,
  nearby: readonly string[],
  home = homedir(),
): Promise<string> {
  // Preserve literal punctuation in existing paths before interpreting spoken punctuation.
  const spoken = spokenPath(name);
  const fromHome = spoken.replace(/^(?:~|home)(?=\/|$)/iu, home);
  if (path.isAbsolute(fromHome)) {
    const exact = await existingPath(path.isAbsolute(name) ? name : fromHome, "directory");
    if (exact) return exact;
    const base = path.parse(fromHome).root;
    const resolved = await matchingRelativePath(base, fromHome.slice(base.length), "directory");
    const folder = resolved && (await existingPath(resolved, "directory"));
    if (folder) return folder;
    throw new Error("Folder not found. Check the path or say “open folder” to browse.");
  }

  const bases = [...new Set([...nearby, home])];
  if (spoken.includes("/")) {
    for (const base of bases) {
      const exact = await existingPath(path.resolve(base, name), "directory");
      if (exact) return exact;
      const resolved = await matchingRelativePath(base, spoken, "directory");
      const folder = resolved && (await existingPath(resolved, "directory"));
      if (folder) return folder;
    }
  } else {
    // Resolve short names in the picker or workspace before searching unrelated locations.
    for (const base of new Set(nearby)) {
      const folder = await matchFolderName(name, [base, ...(await listedFolders(base))]);
      if (folder) return folder;
    }
    const common = defaults["voice.commands.folder_locations"].map((name) => path.join(home, name));
    const locations = [...new Set([home, ...common])].filter((base) => !nearby.includes(base));
    const listings = await Promise.all(locations.map(listedFolders));
    const folder = await matchFolderName(name, [home, ...listings.flat()]);
    if (folder) return folder;
  }
  throw new Error("Folder not found. Say its path or say “open folder” to browse.");
}

function inside(root: string, file: string): boolean {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export async function findNamedFile(root: string, name: string): Promise<string> {
  const spoken = spokenPath(name);
  const exact = resolveInWorkspace(root, name);
  const resolved = await existingPath(exact, "file");
  if (resolved && inside(root, resolved)) {
    const match = await matchingRelativePath(
      root,
      path.relative(root, exact).split(path.sep).join("/"),
      "file",
    );
    if (match) return path.relative(root, match).split(path.sep).join("/");
  }
  resolveInWorkspace(root, spoken);
  if (spoken.includes("/")) {
    const match = await matchingRelativePath(root, spoken, "file");
    const file = match && (await existingPath(match, "file"));
    if (match && file && inside(root, file))
      return path.relative(root, match).split(path.sep).join("/");
    throw new Error("File not found at that workspace path.");
  }

  const files: string[] = [];
  const directories = [""];
  let count = 0;
  for (const parent of directories) {
    const directory = await opendir(resolveInWorkspace(root, parent)).catch(() => null);
    if (!directory) continue;
    for await (const entry of directory) {
      if (++count > defaults["voice.commands.search_limit"]) {
        throw new Error("File search reached the workspace limit. Say the file’s relative path.");
      }
      const relative = joinWorkspacePath(parent, entry.name);
      if (entry.isFile()) files.push(relative);
      if (entry.isDirectory() && !entry.name.startsWith(".") && !excluded.has(entry.name)) {
        directories.push(relative);
      }
    }
  }
  const matches = bestSpokenNames(name, files, (file) => path.posix.basename(file), true);
  if (matches.length > 1)
    throw new Error("More than one file matches. Say its relative path or extension.");
  if (!matches[0]) throw new Error("File not found in this folder. Say its name or relative path.");
  return matches[0];
}
