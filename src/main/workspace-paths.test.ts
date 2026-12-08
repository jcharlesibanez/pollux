import path from "node:path";
import { describe, expect, it } from "vitest";
import { folderFromArgs, joinWorkspacePath, resolveInWorkspace } from "./workspace-paths";

const root = path.resolve("/home/ada/project");

describe("resolveInWorkspace", () => {
  it("resolves the root itself", () => {
    expect(resolveInWorkspace(root, "")).toBe(root);
  });

  it("resolves nested paths", () => {
    expect(resolveInWorkspace(root, "src/app.ts")).toBe(path.join(root, "src", "app.ts"));
  });

  it("allows names that merely start with two dots", () => {
    expect(resolveInWorkspace(root, "..notes")).toBe(path.join(root, "..notes"));
  });

  it("allows .. segments that stay inside the root", () => {
    expect(resolveInWorkspace(root, "src/../README.md")).toBe(path.join(root, "README.md"));
  });

  it.each(["..", "../secrets", "src/../../secrets", "/etc/passwd", "C:\\Windows", "a\0b"])(
    "refuses %j",
    (relativePath) => {
      expect(() => resolveInWorkspace(root, relativePath)).toThrow();
    },
  );
});

describe("joinWorkspacePath", () => {
  it("joins with forward slashes and treats '' as the root", () => {
    expect(joinWorkspacePath("", "src")).toBe("src");
    expect(joinWorkspacePath("src", "app.ts")).toBe("src/app.ts");
  });
});

describe("folderFromArgs", () => {
  it("returns null when no folder is given", () => {
    expect(folderFromArgs([], "/tmp")).toBeNull();
    expect(folderFromArgs(["--remote-debugging-port=9222"], "/tmp")).toBeNull();
  });

  it("resolves the first non-switch argument against the working directory", () => {
    expect(folderFromArgs(["--enable-logging", "code/app"], "/home/ada")).toBe(
      path.resolve("/home/ada", "code/app"),
    );
  });
});
