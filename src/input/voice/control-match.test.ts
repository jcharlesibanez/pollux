import { expect, it } from "vitest";
import { rankControls } from "./control-match";

const match = (phrase: string, labels: string[]) =>
  rankControls(
    phrase,
    labels.map((label) => ({ label })),
    0.66,
    0.14,
  ).map(({ label }) => label);

it("ranks paraphrases against arbitrary control labels", () => {
  expect(match("Could you bring up the folder chooser?", ["Open folder", "Stop gaze"])).toEqual([
    "Open folder",
  ]);
  expect(match("Turn off the camera", ["Calibrate gaze", "Stop gaze"])).toEqual(["Stop gaze"]);
  expect(match("Dot agents", [".agents", "agents"])).toEqual([".agents"]);
  expect(match("Agents", [".agents"])).toEqual([".agents"]);
});

it("keeps close matches and never uses the hidden context as evidence", () => {
  expect(match("Page", ["Page up", "Page down", "Cancel"])).toEqual(["Page up", "Page down"]);
  expect(match("Down", ["Page up", "Page down"])).toEqual(["Page down"]);
  expect(match("Scroll Scroll Scroll", ["Scroll up", "Scroll down"])).toEqual([
    "Scroll up",
    "Scroll down",
  ]);
  expect(match("Don't go to the next page", ["Next page"])).toEqual([]);
  expect(match("We talked about the next page yesterday", ["Next page"])).toEqual([]);
  expect(
    rankControls("cloud edits", [{ label: "Enable cloud edits", exact: true }], 0.66, 0.14),
  ).toEqual([]);
});
