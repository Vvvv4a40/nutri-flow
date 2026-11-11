import { describe, expect, test } from "vitest";
import {
  amount, kilocalories, macroAmount, nutrition, parseNumber, quality,
  requireName, source, sourceName, spokenMacros, spokenNutrition, tryParseNumber,
} from "./nutritionText";

describe("nutritionText", () => {
  test("floating point noise does not change the rounded digits", () => {
    // decimal arithmetic gives exactly 999.5 and 450.5, which round away from zero
    expect(kilocalories(2000.1 - 1000.6)).toBe("1 000");
    expect(kilocalories(150.1 + 150.2 + 150.2)).toBe("451");
    expect(macroAmount(0.1 + 0.2 - 0.3)).toBe("0");
  });

  test("numbers use Russian separators and rounding", () => {
    expect(kilocalories(1234.4)).toBe("1\u00a0234");
    expect(amount(12.345)).toBe("12,35");
    expect(amount(12)).toBe("12");
    expect(macroAmount(12.5)).toBe("13");
  });

  test.each([
    ["12,5", false, true, 12.5],
    [" 150.25 ", true, true, 150.25],
    ["0", false, true, 0],
    ["0", true, false, 0],
    ["-3", false, false, 0],
    ["", false, false, 0],
    ["1 200", false, false, 0],
    ["сто", true, false, 0],
  ] as const)("field number %j with positive=%s", (text, positive, valid, expected) => {
    const number = tryParseNumber(text, positive);
    expect(number !== null).toBe(valid);
    if (valid) expect(number).toBe(expected);
    else expect(number).toBeNull();
  });

  test("short and spoken nutrition match the Android texts", () => {
    const value = { calories: 612.5, proteinGrams: 41.2, fatGrams: 18.6, carbohydratesGrams: 70.4 };
    expect(nutrition(value)).toBe("612,5 ккал · Б 41 · Ж 19 · У 70 г");
    expect(spokenNutrition(value)).toBe("612,5 килокалорий, белки 41, жиры 19, углеводы 70 граммов");
    expect(spokenMacros(41.2, 18.6, 70.4)).toBe("белки 41, жиры 19, углеводы 70 граммов");
    expect(nutrition(612.5, 41.2, 18.6, 70.4)).toBe(nutrition(value));
    expect(spokenNutrition(612.5, 41.2, 18.6, 70.4)).toBe(spokenNutrition(value));
    const product = { ...value, name: "Гречка" };
    expect(nutrition(product)).toBe(nutrition(value));
    expect(spokenNutrition(product)).toBe(spokenNutrition(value));
  });

  test.each([
    ["Exact", "точные данные"],
    ["Verified", "проверенные данные"],
    ["Estimated", "оценочные данные"],
    [null, "качество не установлено"],
  ])("quality %j is named in words", (value, expected) => {
    expect(quality(value)).toBe(expected);
  });

  test.each([
    ["150", 150],
    [" 12,5 ", 12.5],
    ["0.25", 0.25],
  ] as const)("number %j accepts comma and dot", (text, expected) => {
    expect(parseNumber(text, "Вес")).toBe(expected);
  });

  test.each([
    [null, false, "Вес: введите неотрицательное число."],
    ["-1", false, "Вес: введите неотрицательное число."],
    ["абв", false, "Вес: введите неотрицательное число."],
    ["0", true, "Вес: введите положительное число."],
  ] as const)("invalid number %j with positive=%s explains what to enter", (text, positive, message) => {
    expect(() => parseNumber(text, "Вес", positive)).toThrow(new Error(message));
  });

  test("required name is trimmed and blank is rejected", () => {
    expect(requireName("  Гречка ", "Название")).toBe("Гречка");
    expect(() => requireName("  ", "Название")).toThrow(new Error("Заполните поле «Название»."));
  });

  test.each([
    ["ManualInput", "ручной ввод"],
    ["LabelPhoto", "фото этикетки"],
    ["ExternalService", "внешний каталог"],
    ["SavedDish", "сохранённое блюдо"],
    ["WebPage", "веб-страница"],
    ["unknown", "unknown"],
  ])("source %j is named in words", (value, expected) => {
    expect(source(value)).toBe(expected);
  });

  test.each([null, undefined, "1e3", "0x10", "Infinity", "NaN", "1,2,3", "1\u00a0200", "1e999", "999999999999999999999999999999"])(
    "rejects non-decimal field number %j", (value) => {
      expect(tryParseNumber(value)).toBeNull();
    },
  );

  test("keeps decimal signs and rounded zero behavior", () => {
    expect(tryParseNumber("+12,5")).toBe(12.5);
    expect(tryParseNumber(".5")).toBe(0.5);
    expect(tryParseNumber("12.")).toBe(12);
    expect(tryParseNumber("-0")).toBe(0);
    expect(amount(-0.001)).toBe("0");
    expect(macroAmount(-0.1)).toBe("0");
    expect(kilocalories(-0.1)).toBe("0");
    expect(macroAmount(-12.5)).toBe("-13");
  });

  test.each([
    ["ManualInput", "Manual input through NutriFlow API", "Exact", "Ручной ввод пользователя"],
    ["LabelPhoto", "Reviewed nutrition label", "Verified", "Этикетка, проверена пользователем"],
    ["LabelPhoto", "Этикетка, не сверена", "Estimated", "Этикетка, не сверена"],
    ["SavedDish", "Saved NutriFlow dish", "Exact", "Сохранённое блюдо"],
    ["NutriFlowCatalog", "NutriFlow demo dataset", "Unknown", "Каталог NutriFlow"],
    ["ExternalService", "Open Food Facts", "Unknown", "Open Food Facts"],
    ["ExternalService", "Оценка AI", "Estimated", "Оценка AI"],
    ["WebPage", " ", "Unknown", null],
  ])("a source of kind %s named %j is shown in the words of the app", (sourceKind, name, dataQuality, expected) => {
    expect(sourceName({ sourceKind, sourceName: name, dataQuality })).toBe(expected);
  });
});
