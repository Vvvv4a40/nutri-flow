export type NutritionMacro = "protein" | "fat" | "carbs";

export interface MacroNutrition {
  readonly calories: number;
  readonly proteinGrams: number;
  readonly fatGrams: number;
  readonly carbohydratesGrams: number;
}

const proteinKcal = 4;
const fatKcal = 9;
const carbsKcal = 4;

// the shares of the three macros in the energy of a goal, always adding up to 100. the goal form moves one share
// and the other two keep their proportion
export class MacroGoalAllocation {
  readonly proteinPercent: number;
  readonly fatPercent: number;
  readonly carbohydratesPercent: number;

  private constructor(protein: number, fat: number, carbs: number) {
    this.proteinPercent = clampShare(protein);
    this.fatPercent = clampShare(fat);
    this.carbohydratesPercent = clampShare(carbs);
  }

  static fromGrams(proteinGrams: number, fatGrams: number, carbohydratesGrams: number): MacroGoalAllocation {
    if (proteinGrams < 0 || fatGrams < 0 || carbohydratesGrams < 0) throw new RangeError("Grams cannot be negative.");

    if (Math.max(proteinGrams, fatGrams, carbohydratesGrams) === 0) return new MacroGoalAllocation(30, 30, 40);

    const proteinEnergy = proteinGrams * proteinKcal;
    const fatEnergy = fatGrams * fatKcal;
    const total = proteinEnergy + fatEnergy + carbohydratesGrams * carbsKcal;
    const protein = (proteinEnergy * 100) / total;
    const fat = Math.min(100 - protein, (fatEnergy * 100) / total);
    return new MacroGoalAllocation(protein, fat, 100 - (protein + fat));
  }

  withShare(macro: NutritionMacro, percent: number): MacroGoalAllocation {
    if (!(percent >= 0 && percent <= 100)) throw new RangeError("A share is between 0 and 100 percent.");

    const [first, second] =
      macro === "protein"
        ? [this.fatPercent, this.carbohydratesPercent]
        : macro === "fat"
          ? [this.proteinPercent, this.carbohydratesPercent]
          : [this.proteinPercent, this.fatPercent];
    const remaining = 100 - percent;
    const others = first + second;
    const firstPercent = others === 0 ? remaining / 2 : Math.min(remaining, (remaining * first) / others);
    const secondPercent = remaining - firstPercent;

    switch (macro) {
      case "protein":
        return new MacroGoalAllocation(percent, firstPercent, 100 - (percent + firstPercent));
      case "fat":
        return new MacroGoalAllocation(firstPercent, percent, 100 - (firstPercent + percent));
      case "carbs":
        return new MacroGoalAllocation(firstPercent, secondPercent, percent);
    }
  }

  percent(macro: NutritionMacro): number {
    return macro === "protein" ? this.proteinPercent : macro === "fat" ? this.fatPercent : this.carbohydratesPercent;
  }

  toNutrition(calories: number): MacroNutrition {
    if (calories < 0) throw new RangeError("Calories cannot be negative.");

    return {
      calories: positiveZero(calories),
      proteinGrams: positiveZero((calories * (this.proteinPercent / 100)) / proteinKcal),
      fatGrams: positiveZero((calories * (this.fatPercent / 100)) / fatKcal),
      carbohydratesGrams: positiveZero((calories * (this.carbohydratesPercent / 100)) / carbsKcal),
    };
  }
}

// the remainder of 100 can come out a hair below zero, and -0 would print as «-0»
function clampShare(value: number): number {
  return positiveZero(Math.min(Math.max(value, 0), 100));
}

function positiveZero(value: number): number {
  return value === 0 ? 0 : value;
}
