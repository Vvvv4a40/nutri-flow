import type { components } from "../api/schema";
import { MacroGoalAllocation, type NutritionMacro } from "./macroGoalAllocation";
import * as nutritionText from "./nutritionText";

type Nutrition = components["schemas"]["NutritionResponse"];

export interface GoalPreset {
  readonly name: string;
  readonly proteinPercent: number;
  readonly fatPercent: number;
  readonly carbohydratesPercent: number;
}

export const presets: readonly GoalPreset[] = [
  { name: "Баланс", proteinPercent: 30, fatPercent: 30, carbohydratesPercent: 40 },
  { name: "Больше белка", proteinPercent: 40, fatPercent: 30, carbohydratesPercent: 30 },
  { name: "Меньше углеводов", proteinPercent: 35, fatPercent: 45, carbohydratesPercent: 20 },
];

export function describePreset(preset: GoalPreset): string {
  return `${preset.name}: белки ${String(preset.proteinPercent)}, жиры ${String(preset.fatPercent)}, углеводы ${String(preset.carbohydratesPercent)} процентов калорий`;
}

// the goal form without markup: calories as typed, linked macro shares, grams only from MacroGoalAllocation
export class GoalEditor {
  caloriesText: string;
  allocation: MacroGoalAllocation;
  preset: GoalPreset | null;

  constructor(goal: Nutrition | null) {
    this.caloriesText = nutritionText.amount(goal?.calories ?? 2000);
    this.allocation = MacroGoalAllocation.fromGrams(goal?.proteinGrams ?? 0, goal?.fatGrams ?? 0, goal?.carbohydratesGrams ?? 0);
    // a goal saved from a preset, and the 30/30/40 of a new goal, show their chip as chosen
    this.preset =
      presets.find(
        preset =>
          Math.abs(preset.proteinPercent - this.allocation.proteinPercent) < 0.5 &&
          Math.abs(preset.fatPercent - this.allocation.fatPercent) < 0.5 &&
          Math.abs(preset.carbohydratesPercent - this.allocation.carbohydratesPercent) < 0.5,
      ) ?? null;
  }

  setCalories(text: string): void {
    this.caloriesText = text;
  }

  applyPreset(preset: GoalPreset): void {
    this.preset = preset;
    // the shares of a preset are of energy, fromGrams expects grams
    this.allocation = MacroGoalAllocation.fromGrams(preset.proteinPercent / 4, preset.fatPercent / 9, preset.carbohydratesPercent / 4);
  }

  // moving a slider leaves the preset: the shares are the user's own now
  setShare(macro: NutritionMacro, percent: number): void {
    this.allocation = this.allocation.withShare(macro, Math.min(Math.max(percent, 0), 100));
    this.preset = null;
  }

  percent(macro: NutritionMacro): number {
    return this.allocation.percent(macro);
  }

  // zero is no goal for the diary, so it is not accepted as one
  get calories(): number | null {
    return nutritionText.tryParseNumber(this.caloriesText, true);
  }

  grams(macro: NutritionMacro): number | null {
    const goal = this.toGoal();
    if (goal === null) return null;
    return macro === "protein" ? goal.proteinGrams : macro === "fat" ? goal.fatGrams : goal.carbohydratesGrams;
  }

  toGoal(): Nutrition | null {
    const calories = this.calories;
    return calories === null ? null : this.allocation.toNutrition(calories);
  }
}
