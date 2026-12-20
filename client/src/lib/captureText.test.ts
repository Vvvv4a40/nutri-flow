import { describe, expect, test } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import type { components } from "../api/schema";
import {
  aiFailure, confirmText, confirmWithoutText, context, counter, diaryDay, draftContext, matchesLastSubmitted,
  finalWeight, historyTitle, ingredientWeightText, isSingleProduct, isWholeDishEaten, issueText, issueTitle,
  missingNutrition, portionWeight, productSource, review, reviewLineDescription, reviewLineHint, status, title,
  visibleIssues, weight,
} from "./captureText";
import { kilocalories } from "./nutritionText";

type MealSession = components["schemas"]["MealSessionResponse"];
type Dish = components["schemas"]["DishPreviewResponse"];
type Product = components["schemas"]["ProductResponse"];
type Nutrition = components["schemas"]["NutritionResponse"];

const today = "2026-11-03";

function session(status: string, canConfirm: boolean, purpose = "Diary"): MealSession {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    status,
    mealDate: today,
    messages: ["гречка 150 г"],
    previewToken: "token",
    canConfirm,
    clarificationQuestions: [],
    issues: [],
    dishes: [],
    purpose,
  };
}

function nutrition(calories: number, proteinGrams: number, fatGrams: number, carbohydratesGrams: number): Nutrition {
  return { calories, proteinGrams, fatGrams, carbohydratesGrams };
}

function product(name: string, values: Nutrition, dataQuality = "Exact"): Product {
  return {
    name,
    ...values,
    sourceKind: "ManualInput",
    dataQuality,
    sourceName: "Ручной ввод",
    sourceReference: null,
    barcode: null,
    isPersonalVersion: false,
    addedByOtherUser: false,
    isHidden: false,
  };
}

function food(
  name: string,
  resolvedProduct: Product | null,
  grams: number | null,
  weightQuality: string,
  values: Nutrition | null,
  quality: string | null,
): Dish {
  return {
    name,
    finalWeightInGrams: grams,
    finalWeightQuality: weightQuality,
    totalNutrition: values,
    totalNutritionQuality: quality,
    nutritionPer100Grams: null,
    nutritionPer100GramsQuality: null,
    ingredients: [{
      productName: name,
      weightInGrams: grams,
      weightQuality,
      removedWeightInGrams: 0,
      removedWeightQuality: "Exact",
      includedWeightInGrams: grams,
      resolvedProduct,
      nutrition: values,
      alternativeCount: 0,
    }],
    portions: [{ weightInGrams: grams, fractionOfDish: null, weightQuality, nutrition: values, nutritionQuality: quality }],
  };
}

describe("captureText", () => {
  test.each([
    [today, "сегодня, 3 ноября"],
    ["2026-11-02", "вчера, 2 ноября"],
    ["2026-10-30", "30 октября"],
    ["2025-11-03", "3 ноября 2025"],
  ])("the context names the day of the entry for %s", (date, expected) => {
    expect(diaryDay(date, today)).toBe(expected);
    expect(context("Diary", date, today)).toBe(
      `Запись попадёт в дневник за ${expected}. Перед сохранением вы увидите расчёт.`,
    );
  });

  test("the dish context asks for ingredients and the finished weight", () => {
    expect(context("CreateDish", today, today)).toBe(
      "Опишите ингредиенты с весом и сколько весит готовое блюдо. Оно сохранится в разделе «Блюда».",
    );
  });

  test("the counter appears only near the limit", () => {
    expect(counter(0)).toBeNull();
    expect(counter(3200)).toBeNull();
    expect(counter(3201)).toBe("3201/4000");
    expect(counter(4000)).toBe("4000/4000");
  });

  test("the status tells whether the calculation can be confirmed", () => {
    const ready = status(session("ReadyForConfirmation", true), today);
    const missing = status(session("NeedsProducts", false), today);
    const dish = status(session("ReadyForConfirmation", true, "CreateDish"), today);

    expect(ready).toEqual({
      tone: "success",
      icon: "check",
      title: "Готово к подтверждению",
      context: "В дневник · сегодня, 3 ноября",
      hint: "Проверьте состав и порцию. До подтверждения запись не попадёт в дневник.",
    });
    expect(missing).toMatchObject({ tone: "warning", icon: "warning", title: "Не хватает пищевой ценности" });
    expect(missing.hint.startsWith("Добавьте пищевую ценность")).toBe(true);
    expect(dish.context).toBe("Своё блюдо");
    expect(dish.hint).toBe("Проверьте состав и готовый вес. Блюдо сохранится только после подтверждения.");
    expect(title(session("ReadyForConfirmation", true, "CreateDish"), "Diary")).toBe("Проверьте блюдо");
    expect(title(null, "CreateDish")).toBe("Новое блюдо");
    expect(status(session("Confirmed", true), today)).toMatchObject({
      tone: "muted", icon: "check", title: "Уже подтверждено", hint: "Этот расчёт уже подтверждён.",
    });
    expect(status(session("NewStatus", false), today)).toMatchObject({
      tone: "warning", icon: "warning", title: "Проверьте расчёт",
    });
  });

  test("weights say what is unknown and what was removed", () => {
    const ingredient = food("Гречка", null, 150, "Exact", null, null).ingredients[0];
    if (ingredient === undefined) throw new Error("Expected one ingredient");

    expect(weight(null)).toBe("вес не указан");
    expect(finalWeight(null)).toBe("Готовый вес не указан");
    expect(finalWeight(undefined)).toBe("Готовый вес не указан");
    expect(finalWeight(1234)).toBe("Готовый вес 1234 г");
    expect(ingredientWeightText(ingredient)).toBe("150 г");
    expect(ingredientWeightText({ ...ingredient, weightInGrams: 200, removedWeightInGrams: 50 })).toBe(
      "200 г · убрано 50 г · вошло 150 г",
    );
    expect(portionWeight({
      weightInGrams: 62.5, fractionOfDish: 0.25, weightQuality: "Exact", nutrition: null, nutritionQuality: null,
    })).toBe("62,5 г · 25 % блюда");
    expect(portionWeight({
      weightInGrams: null, fractionOfDish: 0.25, weightQuality: "Unknown", nutrition: null, nutritionQuality: null,
    })).toBe("25 % блюда");
    expect(portionWeight({
      weightInGrams: null, fractionOfDish: null, weightQuality: "Unknown", nutrition: null, nutritionQuality: null,
    })).toBe("вес не указан");
    expect(ingredientWeightText({
      ...ingredient, productName: "Рис", weightInGrams: 200, removedWeightInGrams: null,
      removedWeightQuality: "Unknown", includedWeightInGrams: null,
    })).toBe("200 г · сколько убрали, не указано");
    expect(productSource({ ...product("Рис", nutrition(1, 1, 1, 1)), sourceName: "" })).toBe("ручной ввод · точные данные");
    // the server names its own sources in english, the kind already says it in russian
    expect(productSource(product("Рис", nutrition(1, 1, 1, 1)))).toBe("ручной ввод · точные данные");
    expect(productSource({ ...product("Кефир", nutrition(1, 1, 1, 1)), sourceKind: "ExternalService", sourceName: "Open Food Facts" })).toBe("внешний каталог · Open Food Facts · точные данные");
    expect(productSource({ ...product("Рис", nutrition(1, 1, 1, 1)), sourceKind: " ", sourceName: "\t" })).toBe("точные данные");
  });

  test("issues are in Russian and do not repeat the name", () => {
    const missing = {
      code: "product_not_found", dishName: "гречка", ingredientName: "гречка",
      message: "The product is not available in the local catalog.",
    };
    const weight = {
      code: "ingredient_weight_missing", dishName: "Плов", ingredientName: "рис",
      message: "The ingredient weight is required for calculation.",
    };
    const unknown = { code: "new_code", dishName: "Плов", ingredientName: null, message: "Новая проверка." };

    expect(issueTitle(missing)).toBe("гречка");
    expect(issueTitle({ ...missing, ingredientName: "ГРЕЧКА" })).toBe("гречка");
    expect(issueText(missing)).toBe("Этого продукта нет в каталоге. Добавьте его пищевую ценность.");
    expect(issueTitle(weight)).toBe("Плов · рис");
    expect(issueText(weight)).toBe("Укажите вес в поле уточнения.");
    expect(issueTitle(unknown)).toBe("Плов");
    expect(issueText(unknown)).toBe("Новая проверка.");
  });

  test("the hint names only the steps that are left", () => {
    expect(status(session("NeedsProducts", false), today).hint.startsWith("Добавьте пищевую ценность продуктов")).toBe(true);
    expect(status(session("NeedsClarification", false), today)).toMatchObject({
      title: "Нужны уточнения", hint: "Ответьте на вопросы в поле уточнения ниже.",
    });
    const both = { ...session("NeedsProducts", false), clarificationQuestions: ["Сколько граммов «гречка»?"] };
    expect(status(both, today).hint).toBe(
      "Ответьте на вопросы в поле уточнения и добавьте пищевую ценность продуктов, которых нет в каталоге.",
    );
  });

  test("a product without weight asks only for the weight", () => {
    const meal = session("NeedsClarification", false);
    meal.issues = [
      { code: "ingredient_weight_missing", dishName: "гречка", ingredientName: "ГРЕЧКА", message: "" },
      { code: "final_weight_missing", dishName: "Гречка", ingredientName: null, message: "" },
      { code: "portion_missing", dishName: "ГРЕЧКА", ingredientName: null, message: "" },
      { code: "final_weight_missing", dishName: "Плов", ingredientName: null, message: "" },
    ];

    expect(visibleIssues(meal).map(issue => issue.code)).toEqual(["ingredient_weight_missing", "final_weight_missing"]);
    expect(visibleIssues(meal)[1]?.dishName).toBe("Плов");
    expect(meal.issues).toHaveLength(4);
  });

  test("a product eaten on its own is not a dish even without nutrition", () => {
    const dish = food("огурец", null, 80, "Exact", null, null);

    expect(isSingleProduct(dish)).toBe(true);
    expect(isSingleProduct({ ...dish, name: "ОГУРЕЦ" })).toBe(true);
    expect(isSingleProduct({ ...dish, portions: [] })).toBe(false);
    expect(isSingleProduct({ ...dish, name: "Салат" })).toBe(false);
    expect(isSingleProduct({ ...dish, ingredients: [] })).toBe(false);
    expect(isSingleProduct(food("ОГУРЕЦ", product("огурец", nutrition(15, 1, 0, 3)), 80, "Exact", null, null))).toBe(true);
    expect(confirmText(session("ReadyForConfirmation", true, "CreateDish"))).toBe("Сохранить блюдо");
  });

  test("a whole dish needs one portion with a known weight equal to the final weight", () => {
    const dish = food("Плов", null, 200, "Exact", null, null);

    expect(isWholeDishEaten(dish)).toBe(true);
    expect(isWholeDishEaten({ ...dish, finalWeightInGrams: 400 })).toBe(false);
    expect(isWholeDishEaten({ ...dish, portions: [] })).toBe(false);
    expect(isWholeDishEaten({ ...dish, portions: [...dish.portions, ...dish.portions] })).toBe(false);
    expect(isWholeDishEaten(food("Плов", null, null, "Unknown", null, null))).toBe(false);
  });

  test("history separates the description from numbered clarifications", () => {
    expect(historyTitle(0)).toBe("Описание");
    expect(historyTitle(1)).toBe("Уточнение 1");
    expect(historyTitle(2)).toBe("Уточнение 2");
  });

  test("titles and confirmation actions follow the session purpose", () => {
    const diary = session("ReadyForConfirmation", true);
    const dish = session("ReadyForConfirmation", true, "CreateDish");

    expect(title(null, "Diary")).toBe("Запись еды");
    expect(title(null, "CreateDish")).toBe("Новое блюдо");
    expect(title(diary, "CreateDish")).toBe("Проверьте запись");
    expect(title(dish, "Diary")).toBe("Проверьте блюдо");
    expect(confirmText(null)).toBe("Записать в дневник");
    expect(confirmText(diary)).toBe("Записать в дневник");
    expect(confirmText(dish)).toBe("Сохранить блюдо");
    expect(confirmWithoutText(null)).toBe("Записать без уточнения?");
    expect(confirmWithoutText(diary)).toBe("Записать без уточнения?");
    expect(confirmWithoutText(dish)).toBe("Сохранить без уточнения?");
  });

  test("a single food without nutrition keeps the diary title and action", () => {
    const meal = { ...session("NeedsProducts", false), dishes: [food("огурец", null, 80, "Exact", null, null)] };

    expect(title(meal, "Diary")).toBe("Проверьте запись");
    expect(confirmText(meal)).toBe("Записать в дневник");
  });

  test.each([
    [null, "вес не указан"],
    [150, "150 г"],
    [62.5, "62,5 г"],
  ])("weight %s names unknown values or uses a decimal comma", (grams, expected) => {
    expect(weight(grams)).toBe(expected);
  });

  test("the review sums the foods and marks what is estimated", () => {
    const exact = product("Творог", nutrition(100, 16, 5, 3));
    const estimated = { ...exact, name: "Гречка варёная", dataQuality: "Estimated" };
    const meal = session("ReadyForConfirmation", true);
    meal.dishes = [
      food("Творог", exact, 200, "Exact", nutrition(200, 32, 10, 6), "Exact"),
      food("Гречка варёная", estimated, 150, "Estimated", nutrition(165, 6, 2, 32), "Estimated"),
    ];

    const summary = review(meal);

    expect(summary.total).toEqual(nutrition(365, 38, 12, 38));
    expect(summary.estimated).toBe(true);
    expect(summary.lacksNutrition).toBe(false);
    expect(summary.lines).toHaveLength(2);
    expect(summary.lines[0]).toMatchObject({ name: "Творог", estimated: false, detail: "200 г", product: exact });
    expect(summary.lines[1]).toMatchObject({ estimated: true, detail: "≈ 150 г", dishIndex: 1 });
    expect(summary.lines.map(reviewLineDescription)).toEqual([
      "Творог, 200 граммов, 200 килокалорий",
      "Гречка варёная, 150 граммов, примерно 165 килокалорий",
    ]);
  });

  test("the review names a food without nutrition and a dish by its composition", () => {
    const known = product("Гречка", nutrition(110, 4, 1, 21));
    const buckwheat = food("Гречка", known, 150, "Exact", null, null);
    const chicken = food("Курица", null, 120, "Exact", null, null);
    const dish: Dish = {
      ...food("Гречка с курицей", null, 270, "Exact", null, null),
      finalWeightQuality: "Estimated",
      ingredients: [...buckwheat.ingredients, ...chicken.ingredients],
      portions: [{ weightInGrams: 270, fractionOfDish: 1, weightQuality: "Exact", nutrition: null, nutritionQuality: null }],
    };
    const summary = review({ ...session("NeedsProducts", false), dishes: [dish] });

    expect(summary.lines).toHaveLength(1);
    expect(summary.lines[0]).toMatchObject({
      name: "Гречка с курицей",
      missingProduct: "Курица",
      nutrition: null,
      detail: "270 г · Гречка, Курица",
      grams: 270,
      product: null,
      estimated: false,
    });
    expect(summary.lacksNutrition).toBe(true);
    expect(summary.total).toEqual(nutrition(0, 0, 0, 0));
    expect(summary.lines.map(reviewLineDescription)).toEqual(["Гречка с курицей, 270 граммов, нет пищевой ценности"]);
  });

  test("the review sums multiple portions and formats calorie grouping with a no-break space", () => {
    const known = product("Творог", nutrition(100, 16, 5, 3));
    const dish = food("Творог", known, 1000, "Exact", nutrition(1000, 160, 50, 30), "Exact");
    dish.portions.push({
      weightInGrams: 234.5,
      fractionOfDish: null,
      weightQuality: "Exact",
      nutrition: nutrition(234.5, 37.52, 11.725, 7.035),
      nutritionQuality: "Exact",
    });

    const summary = review({ ...session("ReadyForConfirmation", true), dishes: [dish] });

    expect(summary.lines[0]).toMatchObject({ grams: 1234.5, detail: "1234,5 г", estimated: false });
    expect(summary.total.calories).toBeCloseTo(1234.5);
    expect(summary.total.proteinGrams).toBeCloseTo(197.52);
    expect(summary.total.fatGrams).toBeCloseTo(61.725);
    expect(summary.total.carbohydratesGrams).toBeCloseTo(37.035);
    expect(kilocalories(summary.total.calories)).toBe("1\u00a0235");
    expect(summary.lines.map(reviewLineDescription)).toEqual(["Творог, 1234,5 граммов, 1234,5 килокалорий"]);
  });

  test("a line offers another product only for ingredients the catalog has namesakes of", () => {
    const curd = product("Творог 5%", nutrition(121, 17, 5, 1.8));
    const single = food("Творог 5%", curd, 200, "Exact", nutrition(242, 34, 10, 3.6), "Exact");
    const ingredient = single.ingredients[0];
    if (ingredient === undefined) throw new Error("no ingredient");
    const withNamesakes = { ...single, ingredients: [{ ...ingredient, alternativeCount: 2 }] };

    const summary = review({ ...session("ReadyForConfirmation", true), dishes: [single, withNamesakes] });

    expect(summary.lines[0]?.choices).toEqual([]);
    expect(summary.lines[1]?.choices).toEqual([{ productName: "Творог 5%", current: curd }]);
  });

  test("a review description asks for weight when nutrition is known but the amount is missing", () => {
    const known = product("Творог", nutrition(100, 16, 5, 3));
    const summary = review({
      ...session("NeedsClarification", false),
      dishes: [food("Творог", known, null, "Unknown", null, null)],
    });

    expect(summary.lines.map(reviewLineDescription)).toEqual(["Творог, вес не указан, нужен вес"]);
    expect(summary.lacksNutrition).toBe(false);
  });

  test.each([
    ["  гречка 150 г\n", ["чай", "\tгречка 150 г  "], true],
    ["гречка 150 г", ["гречка 150 г", "чай"], false],
    ["", [""], false],
    [" \t\n", [" "], false],
    ["гречка 150 г", [], false],
  ] as const)("matching the last submission trims %j", (text, messages, expected) => {
    expect(matchesLastSubmitted(text, messages)).toBe(expected);
  });

  test.each([
    [today, "Запись за сегодня, 3 ноября"],
    ["2026-11-02", "Запись за вчера, 2 ноября"],
    ["2026-10-30", "Запись за 30 октября"],
  ])("the saved draft context names diary date %s", (mealDate, expected) => {
    expect(draftContext({ purpose: "Diary", mealDate }, today)).toBe(expected);
  });

  test("the saved dish draft context names a new dish", () => {
    expect(draftContext({ purpose: "CreateDish", mealDate: today }, today)).toBe("Новое блюдо");
  });

  test.each([
    [true, "Изменить вес, КБЖУ или убрать",
      "Для некоторых продуктов нет КБЖУ. Нажмите на строку, чтобы указать их самому, или подберите автоматически."],
    [false, "Изменить вес или убрать",
      "Для некоторых продуктов нет КБЖУ. Подберите их автоматически или уточните продукт в поле ниже."],
  ] as const)("review hints reflect whether nutrition can be entered: %s", (canEnterNutrition, hint, missing) => {
    expect(reviewLineHint(canEnterNutrition)).toBe(hint);
    expect(missingNutrition(canEnterNutrition)).toBe(missing);
  });

  test("without estimation the missing nutrition names only the ways that work", () => {
    expect(missingNutrition(true, false)).toBe("Для некоторых продуктов нет КБЖУ. Нажмите на строку, чтобы указать их самому.");
    expect(missingNutrition(false, false)).toBe(
      "Для некоторых продуктов нет КБЖУ. Уточните продукт в поле ниже или уберите строку из записи.",
    );
  });

  test("a network failure says the typed text is saved", () => {
    expect(aiFailure(new NetworkError()).message).toBe("Нет подключения к интернету. Набранный текст сохранён.");
  });

  test.each(["ai_unavailable", "ai_timeout"])("%s says the recognition service is not responding", (code) => {
    const error = new ApiException(503, code, null, "english detail", {}, null, null);

    expect(aiFailure(error).message).toBe(
      "Сервис распознавания сейчас не отвечает. Повторите позже, набранный текст сохранён.",
    );
  });

  test.each([
    ["ai_invalid_response", "Сервис распознавания вернул неполный ответ. Повторите запрос."],
    ["ai_not_configured", "Подбор КБЖУ сейчас недоступен. Уточните продукт в поле ниже или уберите строку из записи."],
    ["input_not_supported", "Не удалось разобрать это описание. Опишите еду иначе или выберите продукт из каталога."],
  ])("%s gives a specific recovery instruction", (code, expected) => {
    expect(aiFailure(new ApiException(503, code, null, "english detail", {}, null, null)).message).toBe(expected);
  });

  test("a rate limit uses the error description and its retry delay", () => {
    const error = new ApiException(503, "ai_rate_limited", null, "english detail", {}, 10, null);
    const failure = aiFailure(error);

    expect(failure.message).toBe("Сервис распознавания занят. Повторите через 10 с.");
    expect(failure.cause).toBe(error);
  });
});
