import { describe, expect, it } from "vitest";
import { jumpRegions } from "./line-jump";

describe("line jump regions", () => {
  it("keeps viewport bands large and preserves the editor's visible line numbers", () => {
    const regions = jumpRegions(
      [
        { number: 20, text: "before fold", y: 25 },
        { number: 35, text: "after fold", y: 120 },
        { number: 36, text: "", y: 200 },
      ],
      360,
      110,
    );

    expect(regions).toEqual([
      { top: 0, height: 120, lines: [{ number: 20, text: "before fold" }] },
      {
        top: 120,
        height: 120,
        lines: [
          { number: 35, text: "after fold" },
          { number: 36, text: "" },
        ],
      },
    ]);
  });

  it("places clipped line centers in the nearest band", () => {
    const lines = [
      { number: 50, text: "top", y: -50 },
      { number: 51, text: "bottom", y: 300 },
    ];
    expect(jumpRegions(lines, 220, 110)).toEqual([
      { top: 0, height: 110, lines: [{ number: 50, text: "top" }] },
      { top: 110, height: 110, lines: [{ number: 51, text: "bottom" }] },
    ]);
    expect(jumpRegions(lines, 100, 110)).toEqual([]);
  });
});
