import { describe, expect, test } from "vitest";
import type { components } from "../api/schema";
import { canvasHeight, canvasWidth, create } from "./arcGeometry";
import type { ArcPath } from "./arcGeometry";

type Nutrition = components["schemas"]["NutritionResponse"];

function nutrition(calories: number, proteinGrams: number, fatGrams: number, carbohydratesGrams: number): Nutrition {
  return { calories, proteinGrams, fatGrams, carbohydratesGrams };
}

const goal = nutrition(2000, 150, 67, 200);

function startOf(path: ArcPath): string {
  return path.data.slice(0, path.data.indexOf(" A "));
}

describe("arcGeometry", () => {
  test("without a goal only the track is drawn", () => {
    const arc = create(nutrition(500, 30, 20, 50), null);
    expect(arc.track.data).toBe("M 35.2 163 A 124.8 124.8 0 0 1 284.8 163");
    expect(arc.zones).toEqual([]);
    expect(arc.fill).toEqual([]);
    expect(arc.exceeded).toEqual([]);
    expect(arc.strokeText).toBe("22");
  });

  test("the goal is split into zones across the whole arc", () => {
    const arc = create(nutrition(0, 0, 0, 0), goal);
    expect(arc.zones.map((zone) => zone.tone)).toEqual(["protein", "fat", "carbs"]);
    expect(arc.zones[0]?.data.startsWith("M 35.2 163 ")).toBe(true);
    expect(arc.zones.at(-1)?.data.endsWith(" 284.8 163")).toBe(true);
    expect(arc.zoneCaps.map((cap) => cap.tone)).toEqual(["protein", "carbs"]);
    expect(arc.fill).toEqual([]);
  });

  test("every macro fills only its own zone", () => {
    const arc = create(nutrition(144, 2, 4, 5), goal);
    expect(arc.fill.map((path) => path.tone)).toEqual(["protein", "fat", "carbs"]);
    for (const [index, path] of arc.fill.entries()) {
      const zone = arc.zones[index];
      expect(zone).toBeDefined();
      if (zone === undefined) throw new Error("missing macro zone");
      expect(startOf(zone)).toBe(startOf(path));
      expect(path.data).not.toBe(zone.data);
    }
    expect(arc.exceeded).toEqual([]);
  });

  test("a full macro covers its zone and an excess is ringed over it", () => {
    const arc = create(nutrition(1500, 200, 30, 100), goal);
    expect(arc.zones[0]?.data).toBeDefined();
    expect(arc.fill[0]?.data).toBe(arc.zones[0]?.data);
    expect(arc.exceeded).toHaveLength(1);
    expect(arc.exceeded[0]?.tone).toBe("danger");
  });

  test("over the goal the whole arc is ringed", () => {
    const arc = create(nutrition(2500, 200, 100, 300), goal);
    expect(arc.exceeded).toHaveLength(1);
    expect(arc.exceeded[0]?.data.endsWith("0 0 1 302.4 163")).toBe(true);
  });

  test("a goal of calories alone fills in the accent colour", () => {
    const arc = create(nutrition(500, 0, 0, 0), nutrition(1000, 0, 0, 0));
    expect(arc.zones).toEqual([]);
    expect(arc.fill).toHaveLength(1);
    expect(arc.fill[0]?.tone).toBe("accent");
    expect(arc.fillCaps).toHaveLength(2);
    expect(arc.fillCaps.at(-1)?.x).toBeCloseTo(160, 2);
  });

  test("SVG attribute text uses invariant numbers", () => {
    const arc = create(nutrition(500, 0, 0, 0), nutrition(1000, 0, 0, 0));
    expect([canvasWidth, canvasHeight]).toEqual([320, 176]);
    expect(arc.fill[0]?.data).toBe("M 35.2 163 A 124.8 124.8 0 0 1 160 38.2");
    expect(arc.fillCaps[0]).toEqual({ x: 35.2, y: 163, radius: 11, tone: "accent", xText: "35.2", yText: "163", radiusText: "11" });
    expect(arc.fillCaps[1]).toEqual({ x: 160, y: 38.2, radius: 11, tone: "accent", xText: "160", yText: "38.2", radiusText: "11" });
  });

  test("zero-calorie goals have only a track", () => {
    const arc = create(nutrition(500, 30, 20, 50), nutrition(0, 150, 67, 200));
    expect([arc.zones, arc.zoneCaps, arc.fill, arc.fillCaps, arc.exceeded]).toEqual([[], [], [], [], []]);
  });

  test("a single macro fills the whole arc and has both end caps", () => {
    const arc = create(nutrition(400, 100, 0, 0), nutrition(400, 100, 0, 0));
    expect(arc.zones).toEqual([{ data: arc.track.data, tone: "protein" }]);
    expect(arc.fill).toEqual(arc.zones);
    expect(arc.zoneCaps.map((cap) => cap.tone)).toEqual(["protein", "protein"]);
    expect(arc.fillCaps).toEqual(arc.zoneCaps);
    expect(arc.exceeded).toEqual([]);
  });
});
