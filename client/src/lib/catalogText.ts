import type { ReportReason } from "../api/catalog";
import { ApiException } from "../api/errors";
import type { components } from "../api/schema";
import type { Tone } from "../components/cx";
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

// before: what the screen says about the product first, for example that the calculation has it now
export function productDescription(product: Product, before: readonly string[] = []): string {
  const labels = [...before, ...productLabels(product).map(label => label.spoken)].map(text => `${text}. `).join("");
  // unknown quality is said by its label already
  const shownQuality = product.dataQuality === "Unknown" ? "" : `. ${quality(product.dataQuality)}`;
  return `${product.name}. ${labels}На 100 граммов: ${spokenNutrition(product)}${shownQuality}`;
}

export type ProductLabel = { text: string; spoken: string; tone: Tone };

// what the row says about where a product comes from; an estimate needs no label, its «≈» stands at the number.
// unknown quality is a product someone typed without a photo of the label: nobody checked it
export function productLabels(product: Product): ProductLabel[] {
  const labels: ProductLabel[] = [];
  if (product.isHidden) labels.push({ text: "скрыт", spoken: "Скрыт из общего поиска", tone: "danger" });
  if (product.isPersonalVersion) labels.push({ text: "ваша версия", spoken: "Ваша версия", tone: "accent" });
  else if (product.addedByOtherUser) labels.push({ text: "от пользователя", spoken: "Добавил другой пользователь", tone: "muted" });
  if (product.dataQuality === "Unknown") labels.push({ text: "не проверено", spoken: "Не проверено", tone: "muted" });
  return labels;
}

export const hiddenNotice =
  "Другие пользователи не видят этот продукт: на него пожаловались или его скрыл администратор. Вы видите его, потому что добавляли его сами.";
export const personalVersionNotice =
  "Это ваша версия продукта с этим штрихкодом: в общей базе у него другие значения. Её видите только вы.";
export const sharedNotice = "Продукт увидят другие пользователи, без вашего имени. Фото этикетки останется только у вас.";

// only a public page is worth showing: a photo of someone's label stays with its author, an own photo has no address
export function sourceLink(product: { sourceReference: string | null }): string | null {
  const reference = product.sourceReference?.trim() ?? "";
  return /^https?:\/\//i.test(reference) ? reference : null;
}

export const reportReasons: readonly { reason: ReportReason; text: string }[] = [
  { reason: "WrongNutrition", text: "Неверные КБЖУ" },
  { reason: "NotFood", text: "Не продукт" },
  { reason: "Duplicate", text: "Дубль" },
];

export const reportTitle = "Что не так с продуктом?";
export const reportAccepted = "Спасибо, мы проверим этот продукт.";

// a personal version is the user's own numbers, there is nobody to tell
export function canReport(product: Product): boolean {
  return !product.isPersonalVersion && product.id !== null && product.id !== undefined;
}

export const chooseTitle = "Выбрать другой продукт";
export const chooseExplanation =
  "В общей базе несколько продуктов с этим названием. Выбранный будет подставляться и в следующие записи.";

export function dishDescription(dish: SavedDish): string {
  return `${dish.name}. На 100 граммов: ${spokenNutrition(dish.nutritionPer100Grams)}. ${quality(dish.nutritionQuality)}`;
}

export const noOwnProducts =
  "Здесь появятся продукты, которые вы добавили или записывали. Найдите продукт в общей базе по названию или добавьте свой.";

export function nothingFound(query: string): string {
  return `В общей базе нет «${query}». Добавьте продукт вручную или по штрихкоду.`;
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
