import { describe, expect, it } from "vitest";
import { parseVoiceCommands } from "./commands";

describe("voice commands", () => {
  it("recognizes a bare folder command and a punctuated chain", () => {
    expect(parseVoiceCommands("Open folder.")).toEqual([{ kind: "folder" }]);
    expect(
      parseVoiceCommands(
        "Pollux, open folder Research and Development, and then go to file Alpha dot T S.",
      ),
    ).toEqual([
      { kind: "folder", name: "Research and Development" },
      { kind: "file", name: "Alpha dot T S" },
    ]);
    expect(parseVoiceCommands("And go to file alpha.")).toEqual([{ kind: "file", name: "alpha" }]);
  });

  it("supports an entirely spoken trip through the picker", () => {
    expect(
      parseVoiceCommands("Open folder, then enter folder projects and open this folder."),
    ).toEqual([
      { kind: "folder" },
      { kind: "enter", name: "projects" },
      { kind: "picker", targetId: "folder:open" },
    ]);
  });

  it("ignores conversation and rejects a chain with an unsupported step", () => {
    expect(parseVoiceCommands("I told him to open folder yesterday.")).toEqual([]);
    expect(parseVoiceCommands("Open folder Pollux and then delete the project.")).toEqual([]);
    expect(parseVoiceCommands("Pause listening.")).toEqual([{ kind: "pause" }]);
  });
});
