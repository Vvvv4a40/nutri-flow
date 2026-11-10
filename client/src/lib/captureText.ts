import { ApiException, NetworkError } from "../api/errors";
import type { components } from "../api/schema";
import { describeError } from "../ui/describeError";
import { addDays, parseIsoDate } from "./dates";
import * as nutritionText from "./nutritionText";

type Nutrition = components["schemas"]["NutritionResponse"];
type Product = components["schemas"]["ProductResponse"];
export type MealSession = components["schemas"]["MealSessionResponse"];
export type Purpose = "Diary" | "CreateDish";

// texts of the food input and the calculation (CaptureText of the blazor client)
export const saved = "Сохранено на устройстве";
export const saveFailed = "Не сохранено. Повторите сохранение.";
export const sessionMissing = "Расчёт не найден. Начните новую запись.";
export const sessionConfirmed = "Этот расчёт уже записан. Начните новую запись.";
export const blocked = "Сначала восстановите или удалите сохранённый текст в записи еды.";
export const unreadableDraft = "Сохранённый ввод недоступен. Он не изменён.";
export const submittedTwice = "Этот текст уже отправлен в текущий расчёт. Удалите копию или явно восстановите текст.";
export const descriptionError = "Опишите, что вы съели, и вес, например: гречка 150 г.";
export const clarificationError = "Напишите уточнение, например ответ на вопрос выше.";
export const weightError = "Введите вес в граммах больше нуля, например 150.";
// the server has no recognition service (the fake provider of development): said before the first tap, not after it
export const noRecognition = "Разбор описания сейчас недоступен. Продукт из каталога и своё блюдо можно записать и без него.";
// the limit of one message on the server
export const maximumLength = 4000;

const dayAndMonth = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });

export function isDish(session: MealSession): boolean {
  return session.purpose === "CreateDish";
}

export function purposeOf(session: MealSession): Purpose {
  return isDish(session) ? "CreateDish" : "Diary";
}

export function title(session: MealSession | null, purpose: Purpose): string {
  if (session !== null) return isDish(session) ? "Проверьте блюдо" : "Проверьте запись";
  return purpose === "CreateDish" ? "Новое блюдо" : "Запись еды";
}

export function confirmText(session: MealSession | null): string {
  return session !== null && isDish(session) ? "Сохранить блюдо" : "Записать в дневник";
}

export function confirmWithoutText(session: MealSession | null): string {
  return session !== null && isDish(session) ? "Сохранить без уточнения?" : "Записать без уточнения?";
}

export function diaryDay(date: string, today: string): string {
  const day = parseIsoDate(date);
  if (day === null) throw new Error(`Not a date: ${date}`);
  const text = dayAndMonth.format(day);
  if (date === today) return `сегодня, ${text}`;
  if (date === addDays(today, -1)) return `вчера, ${text}`;
  return text;
}

export function context(purpose: Purpose, date: string, today: string): string {
  return purpose === "CreateDish"
    ? "Опишите ингредиенты с весом и сколько весит готовое блюдо. Оно сохранится в разделе «Блюда»."
    : `Запись попадёт в дневник за ${diaryDay(date, today)}. Перед сохранением вы увидите расчёт.`;
}

export function placeholder(clarifying: boolean, purpose: Purpose): string {
  if (clarifying && purpose === "Diary") return "Что-то не так? Например: гречки было 150 г, ещё чай с сахаром";
  if (clarifying) return "Ответьте на вопросы или поправьте состав…";
  return purpose === "CreateDish"
    ? "Например: фарш 600 г, лук 150 г, рис 200 г сухого. Готовое блюдо 1180 г"
    : "Например: гречка 200 г, куриная грудка 150 г и огурец";
}

// the counter only appears near the limit, where it helps
export function counter(length: number): string | null {
  return length > maximumLength * 0.8 ? `${String(length)}/${String(maximumLength)}` : null;
}

export function draftContext(draft: { purpose: Purpose; mealDate: string }, today: string): string {
  return draft.purpose === "CreateDish" ? "Новое блюдо" : `Запись за ${diaryDay(draft.mealDate, today)}`;
}

// the text of a draft is the last message of the calculation already: sending it again would repeat it
export function matchesLastSubmitted(text: string, messages: readonly string[]): boolean {
  const trimmed = text.trim();
  const last = messages.at(-1);
  return trimmed.length > 0 && last !== undefined && trimmed === last.trim();
}

export type ReviewLine = {
  dishIndex: number;
  name: string;
  detail: string;
  grams: number | null;
  nutrition: Nutrition | null;
  estimated: boolean;
  // the first ingredient the catalog has no nutrition for
  missingProduct: string | null;
  // the product of a line made of one product, for its own nutrition
  product: Product | null;
};

export type ReviewSummary = { lines: ReviewLine[]; total: Nutrition; estimated: boolean; lacksNutrition: boolean };

// the calculation of a diary meal as the user thinks of it: foods and what they come to
export function review(session: MealSession): ReviewSummary {
  const total = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };
  const lines = session.dishes.map((dish, index): ReviewLine => {
    const portions = dish.portions.map(portion => portion.nutrition).filter(nutrition => nutrition != null);
    const nutrition =
      portions.length === 0 || portions.length !== dish.portions.length
        ? null
        : portions.reduce((sum, portion) => ({
            calories: sum.calories + portion.calories,
            proteinGrams: sum.proteinGrams + portion.proteinGrams,
            fatGrams: sum.fatGrams + portion.fatGrams,
            carbohydratesGrams: sum.carbohydratesGrams + portion.carbohydratesGrams,
          }));
    if (nutrition !== null) {
      total.calories += nutrition.calories;
      total.proteinGrams += nutrition.proteinGrams;
      total.fatGrams += nutrition.fatGrams;
      total.carbohydratesGrams += nutrition.carbohydratesGrams;
    }

    const onlyIngredient = dish.ingredients.length === 1 ? dish.ingredients[0] : undefined;
    const grams =
      dish.portions.length > 0 && dish.portions.every(portion => portion.weightInGrams != null)
        ? dish.portions.reduce((sum, portion) => sum + (portion.weightInGrams ?? 0), 0)
        : (onlyIngredient?.weightInGrams ?? null);
    const weightEstimated =
      dish.portions.some(portion => portion.weightQuality === "Estimated") ||
      dish.ingredients.some(ingredient => ingredient.weightQuality === "Estimated");
    const estimated =
      nutrition !== null &&
      (weightEstimated ||
        dish.portions.some(portion => portion.nutritionQuality === "Estimated") ||
        dish.ingredients.some(ingredient => ingredient.resolvedProduct?.dataQuality === "Estimated"));
    const shownWeight = grams === null ? "вес не указан" : `${weightEstimated ? "≈ " : ""}${weight(grams)}`;
    const detail =
      dish.ingredients.length > 1
        ? `${shownWeight} · ${dish.ingredients.map(ingredient => ingredient.resolvedProduct?.name ?? ingredient.productName).join(", ")}`
        : shownWeight;
    return {
      dishIndex: index,
      name: dish.name,
      detail,
      grams,
      nutrition,
      estimated,
      missingProduct: dish.ingredients.find(ingredient => ingredient.resolvedProduct == null)?.productName ?? null,
      product: onlyIngredient?.resolvedProduct ?? null,
    };
  });

  return {
    lines,
    total,
    estimated: lines.some(line => line.estimated),
    lacksNutrition: lines.some(line => line.missingProduct !== null),
  };
}

export function reviewLineDescription(line: ReviewLine): string {
  const amount = line.grams === null ? "вес не указан" : `${nutritionText.amount(line.grams)} граммов`;
  const energy =
    line.nutrition !== null
      ? `${line.estimated ? "примерно " : ""}${nutritionText.amount(line.nutrition.calories)} килокалорий`
      : line.missingProduct === null
        ? "нужен вес"
        : "нет пищевой ценности";
  return `${line.name}, ${amount}, ${energy}`;
}

// own nutrition of a line comes with the product form of the catalog section; until then the sheet only has the weight
export function reviewLineHint(canEnterNutrition: boolean): string {
  return canEnterNutrition ? "Изменить вес, КБЖУ или убрать" : "Изменить вес или убрать";
}

// names only the ways that work: the own values need the product form, the automatic ones a recognition service
export function missingNutrition(canEnterNutrition: boolean, canEstimate = true): string {
  if (canEnterNutrition) {
    return `Для некоторых продуктов нет КБЖУ. Нажмите на строку, чтобы указать их самому${canEstimate ? ", или подберите автоматически" : ""}.`;
  }
  return canEstimate
    ? "Для некоторых продуктов нет КБЖУ. Подберите их автоматически или уточните продукт в поле ниже."
    : "Для некоторых продуктов нет КБЖУ. Уточните продукт в поле ниже или уберите строку из записи.";
}

export function weight(grams: number | null): string {
  return grams === null ? "вес не указан" : `${nutritionText.amount(grams)} г`;
}

// what a failed request to the recognition service tells the user; the typed text stays in the field and on the device
export function aiFailure(error: unknown): Error {
  if (error instanceof NetworkError) return new Error("Нет подключения к интернету. Набранный текст сохранён.");
  if (error instanceof ApiException) {
    switch (error.code) {
      case "ai_unavailable":
      case "ai_timeout":
      case "external_service_failed":
      case "external_service_timeout":
        return new Error("Сервис распознавания сейчас не отвечает. Повторите позже, набранный текст сохранён.");
      case "ai_invalid_response":
        return new Error("Сервис распознавания вернул неполный ответ. Повторите запрос.");
      case "ai_not_configured":
        return new Error("Подбор КБЖУ сейчас недоступен. Уточните продукт в поле ниже или уберите строку из записи.");
      case "input_not_supported":
        return new Error("Не удалось разобрать это описание. Опишите еду иначе или выберите продукт из каталога.");
    }
  }

  return new Error(describeError(error), { cause: error });
}
