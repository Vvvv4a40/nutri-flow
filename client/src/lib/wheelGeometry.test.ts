import { describe, expect, test } from "vitest";
import type { components } from "../api/schema";
import {
  create, dayState, excessRing, lineLength, planDoneTolerance, ring, ringLength, sectionGap, svgNumber,
} from "./wheelGeometry";

type Nutrition = components["schemas"]["NutritionResponse"];

function nutrition(calories: number, proteinGrams: number, fatGrams: number, carbohydratesGrams: number): Nutrition {
  return { calories, proteinGrams, fatGrams, carbohydratesGrams };
}

// the goal and the days of the approved mock-ups S, T and U
const goal = nutrition(2200, 140, 73, 245);

describe("wheelGeometry", () => {
  test("sections follow the grams of the goal with a gap between them", () => {
    const wheel = create(nutrition(0, 0, 0, 0), goal);
    expect(wheel.sections.map(section => section.tone)).toEqual(["protein", "fat", "carbs"]);
    expect(wheel.sections.map(section => section.zone.dasharray)).toEqual(["180.8 609.47", "94.27 609.47", "316.4 609.47"]);
    expect(wheel.sections.map(section => section.zone.dashoffset)).toEqual(["-3", "-189.8", "-290.07"]);
    const covered = wheel.sections.reduce((sum, section) => sum + section.zone.length, 0);
    expect(covered + sectionGap * 3).toBeCloseTo(ringLength, 6);
    expect(wheel.sections.every(section => section.fill === null && section.excess === null)).toBe(true);
    expect(wheel.calories).toBeNull();
    expect(wheel.overflow).toBeNull();
  });

  test("a section fills with the share of its own goal, the line with the share of calories", () => {
    const wheel = create(nutrition(1354, 92, 48, 139), goal);
    expect(wheel.sections.map(section => section.fill?.dasharray)).toEqual(["118.81 609.47", "61.99 609.47", "179.51 609.47"]);
    // every fill starts where its section starts
    expect(wheel.sections.map(section => section.fill?.dashoffset)).toEqual(wheel.sections.map(section => section.zone.dashoffset));
    expect(wheel.calories?.dasharray).toBe("464.04 753.98");
    expect(wheel.calories?.dashoffset).toBe("0");
    expect(wheel.overflow).toBeNull();
  });

  test("a nutrient over its goal fills its section and marks the excess in the gap, at most one section long", () => {
    const wheel = create(nutrition(1980, 109, 101, 158), goal);
    const fat = wheel.sections[1];
    expect(fat?.fill?.length).toBeCloseTo(fat?.zone.length ?? 0, 9);
    // 28 g over 73 g of the fat section, drawn on the outer circle from the start of the section
    expect(fat?.excess?.dasharray).toBe("42.68 719.42");
    expect(fat?.excess?.dashoffset).toBe("-224.04");
    expect(wheel.sections[0]?.excess).toBeNull();

    const far = create(nutrition(1500, 400, 0, 0), goal).sections[0];
    expect(far?.excess?.length).toBeCloseTo((far?.zone.length ?? 0) * (excessRing.radius / ring.radius), 9);
  });

  test("a fractional excess has a proportional mark", () => {
    const wheel = create(nutrition(1000, 140.4, 0, 0), goal);
    expect(wheel.sections[0]?.excess?.length).toBeCloseTo((wheel.sections[0]?.zone.length ?? 0) * excessRing.radius / ring.radius * 0.4 / 140);
  });

  test("over the calorie goal the line is full and the excess runs a second turn over it", () => {
    const wheel = create(nutrition(2510, 118, 96, 290), goal);
    expect(wheel.calories?.length).toBeCloseTo(lineLength, 9);
    expect(wheel.overflow?.dasharray).toBe("106.24 753.98");
    expect(create(nutrition(9000, 0, 0, 0), goal).overflow?.length).toBeCloseTo(lineLength, 9);
  });

  test("a completed plan keeps actual calorie progress and has no red overflow within tolerance", () => {
    const under = create(nutrition(2150, 140, 73, 245), goal);
    expect(under.calories?.length).toBeCloseTo(lineLength * 2150 / 2200, 9);
    const over = create(nutrition(2250, 140, 73, 245), goal);
    expect(over.calories?.length).toBeCloseTo(lineLength, 9);
    expect(over.overflow).toBeNull();
    // a frame of the animation on the way to the plan done: the line is not full yet
    expect(create(nutrition(2200, 140, 73, 245), goal, nutrition(1000, 0, 0, 0)).calories?.length).toBeLessThan(lineLength);
  });

  test("without a goal the wheel shows only what was eaten", () => {
    const wheel = create(nutrition(640, 30, 20, 80), null);
    expect(wheel.sections.map(section => section.tone)).toEqual(["protein", "fat", "carbs"]);
    expect(wheel.sections.every(section => section.fill === section.zone && section.excess === null)).toBe(true);
    expect(wheel.sections[0]?.zone.length).toBeCloseTo(((ringLength - 3 * sectionGap) * 30) / 130, 9);
    expect(wheel.calories).toBeNull();
    expect(create(nutrition(0, 0, 0, 0), null).sections).toEqual([]);
    // while the numbers count, the sections keep the split of the day and only their fill grows
    const counting = create(nutrition(640, 30, 20, 80), null, nutrition(320, 15, 0, 80));
    expect(counting.sections.map(section => section.zone)).toEqual(wheel.sections.map(section => section.zone));
    expect(counting.sections.map(section => section.fill?.length ?? 0)).toEqual([(wheel.sections[0]?.zone.length ?? 0) / 2, 0, wheel.sections[2]?.zone.length]);
    // a goal of zero calories is no goal
    expect(create(nutrition(640, 30, 0, 0), nutrition(0, 140, 73, 245)).sections[0]?.zone.length).toBeCloseTo(ringLength, 9);
  });

  test("one nutrient takes the whole ring without a gap; a goal of calories alone has no sections", () => {
    const single = create(nutrition(400, 50, 0, 0), nutrition(400, 100, 0, 0));
    expect(single.sections).toHaveLength(1);
    expect(single.sections[0]?.zone.dashoffset).toBe("0");
    expect(single.sections[0]?.zone.length).toBeCloseTo(ringLength, 9);
    expect(single.sections[0]?.fill?.length).toBeCloseTo(ringLength / 2, 9);

    const calories = create(nutrition(500, 10, 10, 10), nutrition(1000, 0, 0, 0));
    expect(calories.sections).toEqual([]);
    expect(calories.calories?.length).toBeCloseTo(lineLength / 2, 9);
  });

  test("svg numbers are invariant and short", () => {
    expect(svgNumber(12.345)).toBe("12.35");
    expect(svgNumber(-0.001)).toBe("0");
    expect(svgNumber(609.4689)).toBe("609.47");
    expect(svgNumber(3)).toBe("3");
  });

  describe("day state", () => {
    test("the tolerance of the plan done is 3 %", () => {
      expect(planDoneTolerance).toBe(0.03);
    });

    test.each([
      [2133.9, "normal"],
      [2134, "done"],
      [2200, "done"],
      [2266, "done"],
      [2266.1, "over"],
      [0, "normal"],
    ] as const)("%f of 2200 kcal is %s", (calories, state) => {
      expect(dayState(nutrition(calories, 0, 0, 0), goal)).toBe(state);
    });

    test("nutrients do not count for the plan, a missing goal is no plan", () => {
      expect(dayState(nutrition(2200, 400, 0, 0), goal)).toBe("done");
      expect(dayState(nutrition(2200, 0, 0, 0), null)).toBe("none");
      expect(dayState(nutrition(2200, 0, 0, 0), nutrition(0, 140, 73, 245))).toBe("none");
      // decimal arithmetic: 97 % of 0.3 is reached by 0.1 + 0.2 - 0.009
      expect(dayState(nutrition(0.1 + 0.2, 0, 0, 0), nutrition(0.3, 0, 0, 0))).toBe("done");
    });
  });
});
