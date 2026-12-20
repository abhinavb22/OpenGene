import { describe, expect, it } from "vitest";
import { LINEAR, packLabelRows, posAtX, xOfPos } from "./linearLayout";

describe("linear map layout", () => {
  it("maps positions to x and back", () => {
    const width = 1000 + 2 * LINEAR.padX;
    expect(xOfPos(width, 2000, 0)).toBe(LINEAR.padX);
    expect(xOfPos(width, 2000, 2000)).toBe(width - LINEAR.padX);
    expect(posAtX(width, 2000, xOfPos(width, 2000, 700))).toBe(700);
    expect(posAtX(width, 2000, -50)).toBe(0);
    expect(posAtX(width, 2000, width + 50)).toBe(2000);
  });

  it("stacks labels that would overlap and keeps apart ones in one row", () => {
    const packed = packLabelRows(
      [
        { id: 1, x: 100, width: 60 },
        { id: 2, x: 120, width: 60 },
        { id: 3, x: 400, width: 60 },
      ],
      0,
      1000,
    );
    const row = (id: number) => packed.find((p) => p.id === id)!.row;
    expect(row(1)).toBe(0);
    expect(row(2)).toBe(1);
    expect(row(3)).toBe(0);
  });

  it("keeps labels inside the bounds", () => {
    const [a, b] = packLabelRows(
      [
        { id: 1, x: 5, width: 60 },
        { id: 2, x: 995, width: 60 },
      ],
      10,
      990,
    );
    expect(a.left).toBe(10);
    expect(b.left + b.width).toBe(990);
  });
});
