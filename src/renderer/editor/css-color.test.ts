import { describe, expect, it } from "vitest";
import { rgbaToHex } from "./css-color";

describe("rgbaToHex", () => {
  it("drops alpha for opaque colors", () => {
    expect(rgbaToHex(18, 20, 26)).toBe("#12141a");
    expect(rgbaToHex(255, 255, 255, 255)).toBe("#ffffff");
  });

  it("keeps alpha for translucent colors", () => {
    expect(rgbaToHex(242, 166, 90, 64)).toBe("#f2a65a40");
    expect(rgbaToHex(0, 0, 0, 0)).toBe("#00000000");
  });

  it("clamps and rounds out-of-range channels", () => {
    expect(rgbaToHex(-4, 300, 127.6)).toBe("#00ff80");
  });
});
