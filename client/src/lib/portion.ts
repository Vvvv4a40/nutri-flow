import type { components } from "../api/schema";

type Nutrition = components["schemas"]["NutritionResponse"];

// nutrition of a portion from the values per 100 g (DishIngredient.CalculateNutrition in the domain). a preview only:
// the server writes its own decimal result, and the screen shows the server's numbers once the portion is saved
export function portionNutrition(per100Grams: Nutrition, grams: number): Nutrition {
  if (!Number.isFinite(grams) || grams <= 0) throw new RangeError("The portion weight must be greater than zero.");
  const factor = grams / 100;
  return {
    calories: per100Grams.calories * factor,
    proteinGrams: per100Grams.proteinGrams * factor,
    fatGrams: per100Grams.fatGrams * factor,
    carbohydratesGrams: per100Grams.carbohydratesGrams * factor,
  };
}
