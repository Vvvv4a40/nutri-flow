import { ApiException, NetworkError } from "../api/errors";
import type { components } from "../api/schema";
import type { AppIconKind } from "../components/AppIcon";
import type { Tone } from "../components/cx";
import { describeError } from "../ui/describeError";
import { addDays, parseIsoDate } from "./dates";
import * as nutritionText from "./nutritionText";

type Nutrition = components["schemas"]["NutritionResponse"];
type Product = components["schemas"]["ProductResponse"];
type DishPreview = components["schemas"]["DishPreviewResponse"];
type IngredientPreview = components["schemas"]["IngredientPreviewResponse"];
type PortionPreview = components["schemas"]["PortionPreviewResponse"];
type WorkflowIssue = components["schemas"]["WorkflowIssueResponse"];
export type MealSession = components["schemas"]["MealSessionResponse"];
export type Purpose = "Diary" | "CreateDish";
export type PreviewStatus = { tone: Tone; icon: AppIconKind; context: string; title: string; hint: string };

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

export function status(session: MealSession, today: string): PreviewStatus {
  let tone: Tone = "warning";
  let icon: AppIconKind = "warning";
  let title = "Проверьте расчёт";
  switch (session.status) {
    case "ReadyForConfirmation":
      tone = "success";
      icon = "check";
      title = "Готово к подтверждению";
      break;
    case "NeedsClarification":
      title = "Нужны уточнения";
      break;
    case "NeedsProducts":
      title = "Не хватает пищевой ценности";
      break;
    case "Confirmed":
      tone = "muted";
      icon = "check";
      title = "Уже подтверждено";
      break;
  }

  let hint: string;
  if (session.status === "Confirmed") {
    hint = "Этот расчёт уже подтверждён.";
  } else if (session.canConfirm) {
    hint = isDish(session)
      ? "Проверьте состав и готовый вес. Блюдо сохранится только после подтверждения."
      : "Проверьте состав и порцию. До подтверждения запись не попадёт в дневник.";
  } else if (session.status === "NeedsProducts") {
    hint = session.clarificationQuestions.length === 0
      ? "Добавьте пищевую ценность продуктов, которых нет в каталоге, — расчёт обновится сам."
      : "Ответьте на вопросы в поле уточнения и добавьте пищевую ценность продуктов, которых нет в каталоге.";
  } else {
    hint = "Ответьте на вопросы в поле уточнения ниже.";
  }
  const context = isDish(session) ? "Своё блюдо" : `В дневник · ${diaryDay(session.mealDate, today)}`;
  return { tone, icon, context, title, hint };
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
  // ingredients the shared catalog has other products of the same name for
  choices: ProductChoice[];
};

// an ingredient of a line and the product the calculation took for it, one of several of that name
export type ProductChoice = { productName: string; current: Product | null };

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
      choices: dish.ingredients
        .filter(ingredient => ingredient.alternativeCount > 0)
        .map(ingredient => ({ productName: ingredient.productName, current: ingredient.resolvedProduct })),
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

export function finalWeight(grams: number | null | undefined): string {
  return grams == null ? "Готовый вес не указан" : `Готовый вес ${weight(grams)}`;
}

export function portionWeight(portion: PortionPreview): string {
  if (portion.fractionOfDish === null) return weight(portion.weightInGrams);
  const fraction = `${nutritionText.amount(portion.fractionOfDish * 100)} % блюда`;
  return portion.weightInGrams === null ? fraction : `${weight(portion.weightInGrams)} · ${fraction}`;
}

export function ingredientWeightText(ingredient: IngredientPreview): string {
  if (ingredient.removedWeightInGrams === null) {
    return `${weight(ingredient.weightInGrams)} · сколько убрали, не указано`;
  }
  return ingredient.removedWeightInGrams > 0
    ? `${weight(ingredient.weightInGrams)} · убрано ${weight(ingredient.removedWeightInGrams)} · вошло ${weight(ingredient.includedWeightInGrams)}`
    : weight(ingredient.weightInGrams);
}

export function isSingleProduct(dish: DishPreview): boolean {
  const only = dish.ingredients.length === 1 ? dish.ingredients[0] : undefined;
  return only !== undefined && dish.portions.length > 0 &&
    (only.resolvedProduct?.name ?? only.productName).toLocaleLowerCase("ru-RU") === dish.name.toLocaleLowerCase("ru-RU");
}

export function visibleIssues(session: MealSession): WorkflowIssue[] {
  const weightless = new Set(session.issues
    .filter(issue => issue.code === "ingredient_weight_missing" &&
      issue.ingredientName?.toLocaleLowerCase("ru-RU") === issue.dishName.toLocaleLowerCase("ru-RU"))
    .map(issue => issue.dishName.toLocaleLowerCase("ru-RU")));
  return session.issues.filter(issue =>
    (issue.code !== "final_weight_missing" && issue.code !== "portion_missing") ||
    !weightless.has(issue.dishName.toLocaleLowerCase("ru-RU")));
}

export function isWholeDishEaten(dish: DishPreview): boolean {
  const only = dish.portions.length === 1 ? dish.portions[0] : undefined;
  return only !== undefined && only.weightInGrams !== null && only.weightInGrams === dish.finalWeightInGrams;
}

export function issueTitle(issue: WorkflowIssue): string {
  return issue.ingredientName === null || issue.ingredientName.toLocaleLowerCase("ru-RU") === issue.dishName.toLocaleLowerCase("ru-RU")
    ? issue.dishName
    : `${issue.dishName} · ${issue.ingredientName}`;
}

export function issueText(issue: WorkflowIssue): string {
  switch (issue.code) {
    case "product_not_found": return "Этого продукта нет в каталоге. Добавьте его пищевую ценность.";
    case "product_ambiguous": return "В каталоге несколько таких продуктов с разной пищевой ценностью. Уточните название в поле уточнения.";
    case "ingredient_weight_missing": return "Укажите вес в поле уточнения.";
    case "removed_weight_missing": return "Укажите в поле уточнения, сколько граммов убрали.";
    case "final_weight_missing": return "Укажите в поле уточнения вес готового блюда.";
    case "portion_missing": return "Укажите в поле уточнения, сколько вы съели.";
    case "single_dish_required": return "Опишите одно блюдо с названием, чтобы сохранить его состав.";
    case "saved_dish_invalid": return "Проверьте название и готовый вес: пищевая ценность получилась больше возможной.";
    default: return issue.message;
  }
}

export function historyTitle(index: number): string {
  return index === 0 ? "Описание" : `Уточнение ${String(index)}`;
}

export function productSource(product: Product): string {
  return [
    product.sourceKind.trim().length > 0 ? nutritionText.source(product.sourceKind) : null,
    nutritionText.outsideSourceName(product),
    nutritionText.quality(product.dataQuality),
  ].filter(value => value !== null).join(" · ");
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

// recognised speech joins the typed text on a new line (MealInputText.AppendTranscript); nothing is cut to fit the
// limit, the words stay with the recording until the text is shorter
export function appendTranscript(current: string, transcript: string): string {
  const text = transcript.trim();
  if (text === "") throw new Error("Введите или распознайте текст описания.");
  const prefix = current.trim() === "" ? "" : current;
  const length = prefix.length + (prefix === "" ? 0 : 1) + text.length;
  if (length > maximumLength) {
    throw new Error(
      `Общий лимит описания — ${String(maximumLength)} символов. Превышение: ${String(length - maximumLength)}. Сократите расшифровку или исходное описание. Тексты не изменены.`,
    );
  }

  return prefix === "" ? text : `${prefix}\n${text}`;
}

// a failed recognition of a recording or a photo: the text, and whether the same file is worth sending again
export type MediaFailure = { message: string; canRetry: boolean };

// manualWay: what works without recognition, as it reads at the end of a sentence («введите текст»).
// unreadable: the server did not take the file itself, another file is what helps
export function mediaFailure(error: unknown, manualWay: string, unreadable: string, unavailable: string): MediaFailure {
  if (error instanceof NetworkError) return { message: `Нет подключения к интернету. Проверьте подключение и повторите или ${manualWay}.`, canRetry: true };
  if (error instanceof ApiException) {
    switch (error.code) {
      // the limit of the recognition service, and the server's own limit of requests to outside services
      case "ai_rate_limited":
      case "too_many_requests":
        return { message: describeError(error), canRetry: true };
      case "ai_unavailable":
      case "ai_timeout":
      case "external_service_failed":
      case "external_service_timeout":
      case "server_unavailable":
      case "internal_error":
        return { message: `Сервис распознавания сейчас не отвечает. Повторите позже или ${manualWay}.`, canRetry: true };
      case "ai_invalid_response":
        return { message: "Сервис распознавания вернул неполный ответ. Повторите запрос.", canRetry: true };
      // the media endpoints answer a missing recognition service with a plain 503
      case "ai_not_configured":
      case "service_unavailable":
        return { message: unavailable, canRetry: false };
      case "validation_failed":
      case "invalid_request":
      case "payload_too_large":
      case "unsupported_media_type":
        return { message: unreadable, canRetry: false };
    }
  }

  return { message: describeError(error), canRetry: false };
}
