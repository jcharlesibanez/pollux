import path from "node:path";

/**
 * Resolves a workspace-relative, `/`-separated path coming from the renderer.
 * Refuses anything that would land outside the workspace root, such as `../` or absolute paths.
 */
export function resolveInWorkspace(root: string, relativePath: string): string {
  if (relativePath.includes("\0")) throw new Error("Paths must not contain NUL bytes.");
  if (path.posix.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) {
    throw new Error(`Expected a path relative to the workspace, got "${relativePath}".`);
  }
  const resolved = path.resolve(root, ...relativePath.split("/"));
  const fromRoot = path.relative(root, resolved);
  if (fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
    throw new Error(`"${relativePath}" is outside the workspace.`);
  }
  return resolved;
}

export function joinWorkspacePath(parent: string, name: string): string {
  return parent === "" ? name : `${parent}/${name}`;
}

/**
 * Picks the folder to open from the command line (`pollux ~/code/app`), skipping Electron and
 * Chromium switches. `args` is argv without the executable (and without the app path in dev).
 */
export function folderFromArgs(args: readonly string[], cwd: string): string | null {
  const candidate = args.find((arg) => !arg.startsWith("-"));
  return candidate === undefined ? null : path.resolve(cwd, candidate);
}
