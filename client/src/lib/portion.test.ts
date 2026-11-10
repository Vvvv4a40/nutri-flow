import { describe, expect, test } from "vitest";
import { portionNutrition } from "./portion";

describe("portionNutrition", () => {
  test("scales nutrition per 100 grams to the ingredient weight", () => {
    const result = portionNutrition({ calories: 200, proteinGrams: 10, fatGrams: 8, carbohydratesGrams: 24 }, 175);

    expect(result.calories).toBeCloseTo(350);
    expect(result.proteinGrams).toBeCloseTo(17.5);
    expect(result.fatGrams).toBeCloseTo(14);
    expect(result.carbohydratesGrams).toBeCloseTo(42);
  });

  test("uses the weight remaining after an explicit removal", () => {
    const result = portionNutrition({ calories: 100, proteinGrams: 10, fatGrams: 4, carbohydratesGrams: 6 }, 200 - 50);

    expect(result.calories).toBeCloseTo(150);
    expect(result.proteinGrams).toBeCloseTo(15);
    expect(result.fatGrams).toBeCloseTo(6);
    expect(result.carbohydratesGrams).toBeCloseTo(9);
  });

  test.each([0, -1, NaN, Infinity, -Infinity])("rejects invalid weight %s", (grams) => {
    expect(() => portionNutrition({ calories: 100, proteinGrams: 10, fatGrams: 4, carbohydratesGrams: 6 }, grams))
      .toThrow(RangeError);
  });
});
