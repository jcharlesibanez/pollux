import { describe, expect, it } from "vitest";
import { describeError } from "./errors";

describe("describeError", () => {
  it("strips Electron's IPC prefix", () => {
    const error = new Error(
      "Error invoking remote method 'workspace:read-file': Error: ENOENT: no such file or directory",
    );

    expect(describeError(error)).toBe("ENOENT: no such file or directory");
  });

  it("strips typed error names too", () => {
    const error = new Error(
      "Error invoking remote method 'workspace:read-file': TypeError: Expected a path",
    );

    expect(describeError(error)).toBe("Expected a path");
  });

  it("leaves other messages alone and handles non-errors", () => {
    expect(describeError(new Error("No folder is open."))).toBe("No folder is open.");
    expect(describeError("plain")).toBe("plain");
  });
});
