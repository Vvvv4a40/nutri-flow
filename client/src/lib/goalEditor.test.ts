import { describe, expect, test } from "vitest";
import { GoalEditor, presets } from "./goalEditor";
import { macroAmount } from "./nutritionText";
import type { NutritionMacro } from "./macroGoalAllocation";

const macros: NutritionMacro[] = ["protein", "fat", "carbs"];

function shares(editor: GoalEditor): number[] {
  return macros.map(macro => editor.percent(macro));
}

describe("GoalEditor", () => {
  test("without a goal the form starts at 2000 calories with a balanced split", () => {
    const editor = new GoalEditor(null);

    expect(editor.caloriesText).toBe("2000");
    shares(editor).forEach((share, index) => {
      expect(share).toBeCloseTo([30, 30, 40][index] ?? Number.NaN, 9);
    });
    expect(editor.preset).toBe(presets[0]);
    const goal = editor.toGoal();
    expect(goal?.calories).toBe(2000);
    expect(goal?.proteinGrams).toBeCloseTo(150, 9);
    expect(goal?.fatGrams).toBeCloseTo((2000 * 0.3) / 9, 9);
    expect(goal?.carbohydratesGrams).toBeCloseTo(200, 9);
  });

  test("an existing goal keeps its calories and shares", () => {
    const editor = new GoalEditor({ calories: 1800, proteinGrams: 180, fatGrams: 60, carbohydratesGrams: 135 });

    expect(editor.caloriesText).toBe("1800");
    expect(editor.preset).toBe(presets[1]);
    expect(editor.percent("protein")).toBeCloseTo(40, 6);
    expect(editor.percent("fat")).toBeCloseTo(30, 6);
    expect(editor.grams("protein")).toBeCloseTo(180, 6);
  });

  test("a preset sets energy shares and a slider leaves it", () => {
    const editor = new GoalEditor(null);
    const proteinPreset = presets[1];
    if (proteinPreset === undefined) throw new Error("The presets changed.");
    editor.caloriesText = "1800";

    editor.applyPreset(proteinPreset);
    expect(editor.preset).toBe(proteinPreset);
    expect(editor.percent("protein")).toBeCloseTo(40, 6);
    expect(editor.grams("protein")).toBeCloseTo(180, 6);

    editor.setShare("fat", 20);

    expect(editor.preset).toBeNull();
    expect(editor.percent("fat")).toBe(20);
    // the other two keep their proportion 40 : 30 within the remaining 80 percent
    expect(editor.percent("protein")).toBeCloseTo(45.714286, 5);
    expect(shares(editor).reduce((sum, share) => sum + share, 0)).toBeCloseTo(100, 9);
  });

  test("slider values outside the range are clamped", () => {
    const editor = new GoalEditor(null);

    editor.setShare("protein", 140);

    expect(shares(editor)).toEqual([100, 0, 0]);
  });

  test("a share that is exactly half a percent in decimal is shown rounded up", () => {
    // 29.5 g, 20.8 g and 23.7 g are 29.5 % protein by energy: floating point gives 29.499999999999996
    const editor = new GoalEditor({ calories: 2000, proteinGrams: 29.5, fatGrams: 20.8, carbohydratesGrams: 23.7 });

    expect(macroAmount(editor.percent("protein"))).toBe("30");
  });

  test("own shares select no preset", () => {
    expect(new GoalEditor({ calories: 2000, proteinGrams: 100, fatGrams: 100, carbohydratesGrams: 200 }).preset).toBeNull();
  });

  // zero would silently remove the goal: the diary treats it as no goal
  test.each(["", "abc", "-100", "0"])("calories %j give no grams and no goal", calories => {
    const editor = new GoalEditor(null);
    editor.caloriesText = calories;

    expect(editor.grams("carbs")).toBeNull();
    expect(editor.toGoal()).toBeNull();
  });

  test("calories take a comma and keep the exact grams", () => {
    const editor = new GoalEditor(null);
    editor.caloriesText = "1750,5";

    const goal = editor.toGoal();

    expect(goal?.calories).toBe(1750.5);
    expect(goal?.proteinGrams).toBeCloseTo((1750.5 * 0.3) / 4, 9);
  });
});
