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
    expect(parseVoiceCommands("I told him to open the agents folder.")).toEqual([]);
    expect(parseVoiceCommands("Where is the agents folder?")).toEqual([]);
    expect(parseVoiceCommands("Open folder Pollux and then delete the project.")).toEqual([]);
    expect(parseVoiceCommands("Pause listening.")).toEqual([{ kind: "pause" }]);
  });

  it.each([
    ["Open the dot agents folder.", "dot agents"],
    ["Open the agents folder.", "agents"],
    ["Agents folder.", "Agents"],
    ["Could you please take me to the .agents directory?", ".agents"],
    ["Show me the folder called agents, please.", "agents"],
  ])("interprets %s as a folder request", (phrase, name) => {
    expect(parseVoiceCommands(phrase)).toEqual([{ kind: "folder", name }]);
  });

  it("combines paraphrased steps and file names without changing their order", () => {
    expect(
      parseVoiceCommands("Open the Research and Development folder, then the README file."),
    ).toEqual([
      { kind: "folder", name: "Research and Development" },
      { kind: "file", name: "README" },
    ]);
    expect(parseVoiceCommands("Agents folder and show me the instructions file.")).toEqual([
      { kind: "folder", name: "Agents" },
      { kind: "file", name: "instructions" },
    ]);
    expect(parseVoiceCommands("Open folder My File")).toEqual([
      { kind: "folder", name: "My File" },
    ]);
  });
});
