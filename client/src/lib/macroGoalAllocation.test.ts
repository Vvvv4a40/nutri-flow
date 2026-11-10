import { describe, expect, test } from "vitest";
import { MacroGoalAllocation, type NutritionMacro } from "./macroGoalAllocation";

const macros: NutritionMacro[] = ["protein", "fat", "carbs"];

function shares(allocation: MacroGoalAllocation): number[] {
  return macros.map(macro => allocation.percent(macro));
}

function expectShares(allocation: MacroGoalAllocation, expected: number[]) {
  shares(allocation).forEach((share, index) => {
    expect(share).toBeCloseTo(expected[index] ?? Number.NaN, 9);
  });
  expect(shares(allocation).reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 9);
}

function energy(nutrition: ReturnType<MacroGoalAllocation["toNutrition"]>): number {
  return nutrition.proteinGrams * 4 + nutrition.fatGrams * 9 + nutrition.carbohydratesGrams * 4;
}

function othersOf(macro: NutritionMacro): NutritionMacro[] {
  return macros.filter(other => other !== macro);
}

describe("MacroGoalAllocation", () => {
  const base = () => MacroGoalAllocation.fromGrams(75, 20, 130);

  test("grams become energy shares by the 4-9-4 factors", () => {
    expectShares(base(), [30, 18, 52]);
  });

  test("a calorie target fixes all three gram amounts", () => {
    const nutrition = base().toNutrition(1700);
    expect(nutrition.calories).toBe(1700);
    expect(nutrition.proteinGrams).toBeCloseTo(127.5, 9);
    expect(nutrition.fatGrams).toBeCloseTo(34, 9);
    expect(nutrition.carbohydratesGrams).toBeCloseTo(221, 9);
    expect(energy(nutrition)).toBeCloseTo(1700, 9);
  });

  test("no grams start from the technical 30-30-40 split", () => {
    expectShares(MacroGoalAllocation.fromGrams(0, 0, 0), [30, 30, 40]);
  });

  test("moving one share redistributes the other two proportionally", () => {
    const original = MacroGoalAllocation.fromGrams(100, 20, 55);
    expectShares(original.withShare("protein", 20), [20, 36, 44]);
    expectShares(original, [50, 22.5, 27.5]);
  });

  test.each(macros)("%s share keeps the ratio of the other two", macro => {
    const original = base();
    const adjusted = original.withShare(macro, 37.123456789);
    const [first, second] = othersOf(macro) as [NutritionMacro, NutritionMacro];

    expect(adjusted.percent(macro)).toBe(37.123456789);
    expect(adjusted.percent(first) / adjusted.percent(second)).toBeCloseTo(original.percent(first) / original.percent(second), 9);
    expect(shares(adjusted).reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 9);
  });

  test.each(macros)("a full %s share leaves zero for the others", macro => {
    const adjusted = base().withShare(macro, 100);
    expect(adjusted.percent(macro)).toBe(100);
    for (const other of othersOf(macro)) expect(Object.is(adjusted.percent(other), 0)).toBe(true);
    expect(energy(adjusted.toNutrition(1700))).toBeCloseTo(1700, 9);
  });

  test.each(macros)("lowering a single full %s share splits the rest evenly", macro => {
    const adjusted = MacroGoalAllocation.fromGrams(0, 0, 0).withShare(macro, 100).withShare(macro, 20);
    expect(adjusted.percent(macro)).toBe(20);
    for (const other of othersOf(macro)) expect(adjusted.percent(other)).toBeCloseTo(40, 9);
  });

  test.each(macros)("a zero %s share gives the whole target to the others", macro => {
    const adjusted = base().withShare(macro, 0);
    expect(Object.is(adjusted.percent(macro), 0)).toBe(true);
    expect(energy(adjusted.toNutrition(1700))).toBeCloseTo(1700, 9);
  });

  test("repeated adjustments keep the chosen share and the total energy", () => {
    let allocation = MacroGoalAllocation.fromGrams(119, 67, 233);
    const percentages = [0, 100, 33.333333333333336, 1, 99, 1e-12, 99.99999999999, 73.5, 17.125, 48.76543210987654];

    for (let round = 0; round < 20; round++) {
      for (const macro of macros) {
        for (const percentage of percentages) {
          allocation = allocation.withShare(macro, percentage);
          expect(allocation.percent(macro)).toBe(percentage);
          for (const share of shares(allocation)) {
            expect(share).toBeGreaterThanOrEqual(0);
            expect(Object.is(share, -0)).toBe(false);
          }
          expect(shares(allocation).reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 9);
          expect(energy(allocation.toNutrition(1700))).toBeCloseTo(1700, 6);
        }
      }
    }
  });

  test("incoherent grams are normalised against the chosen calories", () => {
    const normalised = MacroGoalAllocation.fromGrams(100, 50, 150).toNutrition(1700);
    expect(normalised.proteinGrams).toBeCloseTo(117.24137931, 6);
    expect(normalised.fatGrams).toBeCloseTo(58.62068966, 6);
    expect(normalised.carbohydratesGrams).toBeCloseTo(175.86206897, 6);
  });

  test("the fat share of the initial split is a recurring fraction", () => {
    const nutrition = MacroGoalAllocation.fromGrams(0, 0, 0).toNutrition(1700);
    expect(nutrition.proteinGrams).toBeCloseTo(127.5, 9);
    expect(nutrition.fatGrams).toBeCloseTo(56.666666667, 6);
    expect(nutrition.carbohydratesGrams).toBeCloseTo(170, 9);
  });

  test("zero calories give positive zeros", () => {
    const nutrition = base().toNutrition(0);
    for (const value of Object.values(nutrition)) expect(Object.is(value, 0)).toBe(true);
  });

  test("negative grams, shares outside 0..100 and negative calories are refused", () => {
    expect(() => MacroGoalAllocation.fromGrams(-1, 0, 0)).toThrow(RangeError);
    expect(() => MacroGoalAllocation.fromGrams(0, -1, 0)).toThrow(RangeError);
    expect(() => MacroGoalAllocation.fromGrams(0, 0, -1)).toThrow(RangeError);
    expect(() => base().withShare("protein", -1)).toThrow(RangeError);
    expect(() => base().withShare("protein", 101)).toThrow(RangeError);
    expect(() => base().withShare("protein", Number.NaN)).toThrow(RangeError);
    expect(() => base().toNutrition(-1)).toThrow(RangeError);
    expectShares(base(), [30, 18, 52]);
  });
});
