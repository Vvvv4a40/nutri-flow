import { ApiException } from "../api/errors";
import type { components } from "../api/schema";
import { diaryDay } from "./captureText";
import { plural } from "./diaryText";
import { amount, kilocalories, spokenNutrition, quality, source, sourceName } from "./nutritionText";

type Product = components["schemas"]["ProductResponse"];
type SavedDish = components["schemas"]["SavedDishResponse"];
type IngredientPreview = components["schemas"]["IngredientPreviewResponse"];

export const openFoodFactsUnreachable =
  "Не удалось проверить штрихкод: нет связи с Open Food Facts. Повторите позже или добавьте продукт вручную.";
export const barcodeNotFound =
  "В Open Food Facts нет этого продукта или его полной пищевой ценности. Добавьте продукт вручную по упаковке.";
export const barcodeUnread = "Не получилось прочитать штрихкод. Снимите его крупнее, ровно и без бликов или введите цифры.";

// the server answers for open food facts with 502 and 504; anything else is said as for any request
export function barcodeError(error: unknown): unknown {
  return error instanceof ApiException && (error.code === "external_service_failed" || error.code === "external_service_timeout")
    ? new Error(openFoodFactsUnreachable, { cause: error })
    : error;
}

export const replaceTitle = "Заменить текущий расчёт?";
export const replaceMessage = "Неподтверждённый расчёт и набранный текст заменятся новым расчётом. Дневник не изменится.";

export function confirmReplace(runner: {
  confirm: (title: string, message: string, accept: string, cancel: string) => Promise<boolean>;
}): () => Promise<boolean> {
  return () => runner.confirm(replaceTitle, replaceMessage, "Заменить", "Оставить");
}

export function searchSummary(search: {
  failed: boolean;
  results: readonly Product[] | null;
  resultsQuery: string;
}): string {
  if (search.failed) return "Не удалось открыть каталог";
  if (search.results === null) return "";
  if (search.results.length > 0) {
    return search.resultsQuery.length > 0
      ? `«${search.resultsQuery}»: ${products(search.results.length)}`
      : products(search.results.length);
  }
  return search.resultsQuery.length > 0 ? `«${search.resultsQuery}»: ничего не найдено` : "Нет продуктов";
}

export function products(count: number): string {
  return plural(count, "продукт", "продукта", "продуктов");
}

export function dishes(count: number): string {
  return plural(count, "блюдо", "блюда", "блюд");
}

export function per100Calories(calories: number, quality: string | null | undefined): string {
  return `${quality === "Estimated" ? "≈ " : ""}${kilocalories(calories)}`;
}

export function productDescription(product: Product): string {
  return `${product.name}. На 100 граммов: ${spokenNutrition(product)}. ${quality(product.dataQuality)}`;
}

export function dishDescription(dish: SavedDish): string {
  return `${dish.name}. На 100 граммов: ${spokenNutrition(dish.nutritionPer100Grams)}. ${quality(dish.nutritionQuality)}`;
}

export function nothingFound(query: string): string {
  return `В каталоге нет «${query}». Добавьте продукт вручную или по штрихкоду.`;
}

export function mealDay(date: string, today: string): string {
  return `Запись попадёт в дневник за ${diaryDay(date, today)}.`;
}

export function ingredientWeight(weight: number, removed: number): string {
  return removed > 0 ? `${amount(weight)} г, не вошло ${amount(removed)} г` : `${amount(weight)} г`;
}

export function savedIngredientWeight(ingredient: IngredientPreview): string {
  const weight = amount(ingredient.weightInGrams ?? 0);
  return ingredient.removedWeightInGrams !== null && ingredient.removedWeightInGrams > 0
    ? `${weight} г · не вошло ${amount(ingredient.removedWeightInGrams)} г`
    : `${weight} г`;
}

export function ingredientSource(product: Product): string {
  return [
    sourceName(product) ?? (product.sourceKind.trim().length > 0 ? source(product.sourceKind) : null),
    quality(product.dataQuality),
  ].filter(value => value !== null).join(" · ");
}

export function barcodeProblem(text: string | null | undefined): string | null {
  const value = (text ?? "").trim();
  if (value.length === 0) return "Введите цифры под штрихкодом, например 4600000000000.";
  if (/[^0-9]/.test(value)) return "Введите только цифры, без пробелов и букв.";
  if (![8, 12, 13, 14].includes(value.length)) {
    return `В штрихкоде 8, 12, 13 или 14 цифр, а введено ${String(value.length)}. Проверьте цифры под штрихкодом.`;
  }
  return null;
}
