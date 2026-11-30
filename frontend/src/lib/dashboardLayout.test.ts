import { describe, expect, it } from "vitest";
import { desktopWidgetPlacement, fitsWidgetSlot } from "./dashboardLayout";

describe("dashboard placement", () => {
  const middle = { x: 0, y: 3, w: 4, h: 3 };
  const lower = { x: 0, y: 6, w: 4, h: 3 };

  it("accepts an empty slot above an existing widget and rejects an occupied slot", () => {
    expect(fitsWidgetSlot({ ...lower, y: 0 }, [middle])).toBe(true);
    expect(fitsWidgetSlot({ ...lower, y: 2 }, [middle])).toBe(false);
    expect(fitsWidgetSlot({ ...lower, x: 10 }, [middle])).toBe(false);
  });

  it("renders saved holes without overlapping legacy layouts", () => {
    expect(desktopWidgetPlacement(middle, [lower])).toEqual({ gridColumn: "1 / span 4", gridRow: "4 / span 3" });
    expect(desktopWidgetPlacement(middle, [{ ...lower, y: 4 }])).toEqual({ gridColumn: "span 4" });
  });
});
