import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { findNamedFile, findNamedFolder } from "./voice-paths";

let home: string;
let workspace: string;

beforeEach(async () => {
  home = await realpath(await mkdtemp(path.join(tmpdir(), "pollux-voice-paths-")));
  workspace = path.join(home, "Projects", "North-Star");
  await mkdir(path.join(workspace, "src"), { recursive: true });
  await mkdir(path.join(workspace, "node_modules", "test"), { recursive: true });
  await writeFile(path.join(workspace, "src", "alpha.ts"), "sample");
  await writeFile(path.join(workspace, "node_modules", "test", "alpha.ts"), "dependency");
});

afterEach(() => rm(home, { recursive: true, force: true }));

it("resolves folder names and spoken paths, then finds a file inside the selected folder", async () => {
  await expect(findNamedFolder("north star", [], home)).resolves.toBe(workspace);
  await expect(
    findNamedFolder("home slash projects slash north dash star", [], home),
  ).resolves.toBe(workspace);
  await expect(findNamedFile(workspace, "Alpha")).resolves.toBe("src/alpha.ts");
  await expect(findNamedFile(workspace, "S R C slash alpha dot T S")).resolves.toBe("src/alpha.ts");
});

it("requires a more specific name when files or folders tie", async () => {
  await mkdir(path.join(home, "Documents", "North-Star"), { recursive: true });
  await expect(findNamedFolder("North-Star", [], home)).rejects.toThrow("More than one folder");
  await writeFile(path.join(workspace, "alpha.js"), "other sample");
  await expect(findNamedFile(workspace, "alpha")).rejects.toThrow("More than one file");
  await expect(findNamedFile(workspace, "alpha dot J S")).resolves.toBe("alpha.js");
});

it("keeps named file search inside the open workspace", async () => {
  await writeFile(path.join(home, "elsewhere.txt"), "outside");
  await symlink(home, path.join(workspace, "outside"), "dir");
  await expect(findNamedFile(workspace, "outside slash elsewhere dot txt")).rejects.toThrow(
    "File not found",
  );
  await expect(findNamedFile(workspace, "../elsewhere.txt")).rejects.toThrow(
    "outside the workspace",
  );
});

it("resolves spoken and omitted dots against the current folder before unrelated locations", async () => {
  const hidden = path.join(workspace, ".agents");
  await mkdir(hidden);
  await mkdir(path.join(home, ".agents"));
  for (const name of ["agents", "dot agents", ".agents", "dot agent’s"]) {
    await expect(findNamedFolder(name, [workspace], home)).resolves.toBe(hidden);
  }
  const visible = path.join(workspace, "agents");
  await mkdir(visible);
  await expect(findNamedFolder("agents", [workspace], home)).resolves.toBe(visible);
  await expect(findNamedFolder("dot agents", [workspace], home)).resolves.toBe(hidden);
  await expect(findNamedFolder("dot agent’s", [workspace], home)).resolves.toBe(hidden);
});
