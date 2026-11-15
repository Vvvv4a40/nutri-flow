import { describe, expect, test, vi } from "vitest";
import type { components } from "../api/schema";
import {
  barcodeProblem, canReport, confirmReplace, dishes, dishDescription, ingredientSource, ingredientWeight, mealDay,
  nothingFound, per100Calories, productDescription, products, replaceMessage, replaceTitle, savedIngredientWeight,
  productLabels, reportReasons, searchSummary, sourceLink,
} from "./catalogText";

type Product = components["schemas"]["ProductResponse"];
type IngredientPreview = components["schemas"]["IngredientPreviewResponse"];

const product: Product = {
  name: "Творог",
  calories: 121,
  proteinGrams: 17.2,
  fatGrams: 5,
  carbohydratesGrams: 1.8,
  sourceKind: "ManualInput",
  dataQuality: "Exact",
  sourceName: "Ручной ввод пользователя",
  sourceReference: null,
  barcode: null,
  isPersonalVersion: false,
  addedByOtherUser: false,
  isHidden: false,
};

const ingredient: IngredientPreview = {
  productName: "Творог",
  weightInGrams: 200,
  weightQuality: "Exact",
  removedWeightInGrams: 50,
  removedWeightQuality: "Exact",
  includedWeightInGrams: 150,
  resolvedProduct: product,
  nutrition: null,
  alternativeCount: 0,
};

describe("catalogText", () => {
  test.each([
    ["", "Введите цифры под штрихкодом"],
    [null, "Введите цифры под штрихкодом"],
    [undefined, "Введите цифры под штрихкодом"],
    [" \t\n", "Введите цифры под штрихкодом"],
    ["4600 0000", "Введите только цифры"],
    ["1234567a", "Введите только цифры"],
    ["１２３４５６７８", "Введите только цифры"],
    ["١٢٣٤٥٦٧٨", "Введите только цифры"],
    ["12345", "В штрихкоде 8, 12, 13 или 14 цифр, а введено 5."],
  ])("the barcode field says what to type for %j", (text, start) => {
    expect(barcodeProblem(text)?.startsWith(start)).toBe(true);
  });

  test.each(["12345678", "123456789012", " 4600000000017 ", "12345678901234"])(
    "a barcode of a supported length is accepted: %j", (text) => {
      expect(barcodeProblem(text)).toBeNull();
    },
  );

  test("lists count and mark estimates", () => {
    expect(products(1)).toBe("1 продукт");
    expect(products(3)).toBe("3 продукта");
    expect(dishes(12)).toBe("12 блюд");
    expect(dishes(22)).toBe("22 блюда");
    expect(per100Calories(1234, "Estimated")).toBe("≈ 1\u00a0234");
    expect(per100Calories(110, "Exact")).toBe("110");
    expect(ingredientWeight(200, 50)).toBe("200 г, не вошло 50 г");
    expect(ingredientWeight(1234, 0)).toBe("1234 г");
    expect(productDescription(product)).toBe(
      "Творог. На 100 граммов: 121 килокалорий, белки 17, жиры 5, углеводы 2 граммов. точные данные",
    );
  });

  test("the ingredient source does not repeat its kind", () => {
    expect(ingredientSource(product)).toBe("Ручной ввод пользователя · точные данные");
    expect(ingredientSource({
      ...product,
      name: "Кефир",
      calories: 53,
      proteinGrams: 2.9,
      fatGrams: 2.5,
      carbohydratesGrams: 4,
      sourceKind: "ExternalService",
      dataQuality: "Unknown",
      sourceName: "",
      barcode: "4600000000017",
    })).toBe("внешний каталог · качество не установлено");
    expect(ingredientSource({ ...product, sourceKind: "ExternalService", sourceName: "Оценка AI", dataQuality: "Estimated" })).toBe("Оценка AI · оценочные данные");
    expect(ingredientSource({ ...product, sourceName: "Manual input through NutriFlow API" })).toBe("Ручной ввод пользователя · точные данные");
    expect(ingredientSource({ ...product, sourceKind: " \t", sourceName: " " })).toBe("точные данные");
  });

  test.each([
    [{ failed: true, results: null, resultsQuery: "" }, "Не удалось открыть каталог"],
    [{ failed: true, results: [product], resultsQuery: "творог" }, "Не удалось открыть каталог"],
    [{ failed: false, results: null, resultsQuery: "творог" }, ""],
    [{ failed: false, results: [product], resultsQuery: "творог" }, "«творог»: 1 продукт"],
    [{ failed: false, results: [product, product, product], resultsQuery: "" }, "3 продукта"],
    [{ failed: false, results: [], resultsQuery: "рис" }, "«рис»: ничего не найдено"],
    [{ failed: false, results: [], resultsQuery: "" }, "Нет продуктов"],
  ])("the search summary describes %j", (search, expected) => {
    expect(searchSummary(search)).toBe(expected);
  });

  test("a missing product names the query and ways to add it", () => {
    expect(nothingFound("рис")).toBe("В общей базе нет «рис». Добавьте продукт вручную или по штрихкоду.");
  });

  test("a dish description uses its saved nutrition and quality", () => {
    expect(dishDescription({
      id: "dish",
      name: "Сырники",
      sourceSessionId: "session",
      finalWeightInGrams: 500,
      nutritionPer100Grams: product,
      nutritionQuality: "Estimated",
    })).toBe("Сырники. На 100 граммов: 121 килокалорий, белки 17, жиры 5, углеводы 2 граммов. оценочные данные");
  });

  test("the meal day names the diary date", () => {
    expect(mealDay("2026-11-03", "2026-11-03")).toBe("Запись попадёт в дневник за сегодня, 3 ноября.");
    expect(mealDay("2026-11-02", "2026-11-03")).toBe("Запись попадёт в дневник за вчера, 2 ноября.");
  });

  test("saved ingredient weights show removal and use zero for a missing weight", () => {
    expect(savedIngredientWeight(ingredient)).toBe("200 г · не вошло 50 г");
    expect(savedIngredientWeight({ ...ingredient, removedWeightInGrams: 0 })).toBe("200 г");
    expect(savedIngredientWeight({ ...ingredient, weightInGrams: null, removedWeightInGrams: null })).toBe("0 г");
  });

  test.each([true, false])("replacement asks only when invoked and returns %s", async (accepted) => {
    const runner = { confirm: vi.fn<(title: string, message: string, accept: string, cancel: string) => Promise<boolean>>()
      .mockResolvedValue(accepted) };
    const confirm = confirmReplace(runner);

    expect(runner.confirm).not.toHaveBeenCalled();
    expect(replaceTitle).toBe("Заменить текущий расчёт?");
    expect(replaceMessage).toBe("Неподтверждённый расчёт и набранный текст заменятся новым расчётом. Дневник не изменится.");
    await expect(confirm()).resolves.toBe(accepted);
    expect(runner.confirm).toHaveBeenCalledExactlyOnceWith(replaceTitle, replaceMessage, "Заменить", "Оставить");
  });

  test("labels say whose product it is and that nobody checked it", () => {
    const other = { ...product, addedByOtherUser: true, dataQuality: "Unknown" };
    expect(productLabels(product)).toEqual([]);
    expect(productLabels(other).map(label => label.text)).toEqual(["от пользователя", "не проверено"]);
    expect(productLabels({ ...other, isPersonalVersion: true, dataQuality: "Exact" }).map(label => label.text)).toEqual(["ваша версия"]);
    expect(productLabels({ ...product, isHidden: true }).map(label => label.text)).toEqual(["скрыт"]);
    // an estimate is marked by «≈» at its number, not by a label
    expect(productLabels({ ...product, dataQuality: "Estimated" })).toEqual([]);
  });

  test("the spoken name of a row starts with the product and says its labels", () => {
    expect(productDescription({ ...product, addedByOtherUser: true, dataQuality: "Unknown" }, ["Сейчас в расчёте"])).toBe(
      "Творог. Сейчас в расчёте. Добавил другой пользователь. Не проверено. На 100 граммов: 121 килокалорий, белки 17, жиры 5, углеводы 2 граммов",
    );
  });

  test.each([
    ["label-photo", null],
    ["label-photo:1.jpg", null],
    ["ai-estimate", null],
    [null, null],
    ["https://world.openfoodfacts.org/product/4600000000000", "https://world.openfoodfacts.org/product/4600000000000"],
  ])("only a public page is shown as the source: %s", (reference, shown) => {
    expect(sourceLink({ sourceReference: reference })).toBe(shown);
  });

  test("a personal version or a product without a number cannot be reported", () => {
    expect(canReport({ ...product, id: 5 })).toBe(true);
    expect(canReport({ ...product, id: 5, isPersonalVersion: true })).toBe(false);
    expect(canReport(product)).toBe(false);
    expect(reportReasons.map(reason => [reason.reason, reason.text])).toEqual([
      ["WrongNutrition", "Неверные КБЖУ"],
      ["NotFood", "Не продукт"],
      ["Duplicate", "Дубль"],
    ]);
  });
});
