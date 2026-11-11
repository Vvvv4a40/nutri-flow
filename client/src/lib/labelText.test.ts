import { describe, expect, test } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import type { LabelDraft } from "../api/media";
import * as labelText from "./labelText";

function draft(changes: Partial<LabelDraft> = {}): LabelDraft {
  return {
    photoReference: "label-photo:1.jpg",
    productName: "Йогурт",
    basis: "Per100Grams",
    calories: 62,
    proteinGrams: 4.1,
    fatGrams: 1.5,
    carbohydratesGrams: 6.8,
    clarificationQuestions: [],
    canCreateProduct: true,
    ...changes,
  };
}

function problem(status: number, code: string, retryAfter: number | null = null): ApiException {
  return new ApiException(status, code, null, null, {}, retryAfter);
}

describe("labelText", () => {
  test.each([
    ["Per100Grams", false, true],
    ["Per100Grams", true, false],
    ["PerServing", false, true],
    ["PerServing", true, false],
    ["Per100Milliliters", false, true],
    ["Unknown", false, true],
  ] as const)("values %s checked %s need the check: %s", (basis, isChecked, problem) => {
    // the server keeps a label product as checked data, so nothing is saved unchecked
    expect(labelText.checkProblem(basis, isChecked) !== null).toBe(problem);
  });

  test("notes say what the label gave", () => {
    expect(labelText.note("Per100Grams")).toBe("Распознаны значения на 100 г. Сверьте каждое поле с упаковкой.");
    expect(labelText.note("PerServing")).toMatch(/^На этикетке значения на порцию\. Пересчитайте их на 100 г/);
    expect(labelText.note("Unknown")).toMatch(/^Не удалось определить, на 100 г или на порцию/);
    expect(labelText.valuesTitle("Per100Grams")).toBe("Пищевая ценность на 100 г");
    expect(labelText.valuesTitle("PerServing")).toBe("Значения на порцию — пересчитайте на 100 г");
    expect(labelText.valuesTitle("Per100Milliliters")).toBe("Значения на 100 мл — пересчитайте на 100 г");
    expect(labelText.checkProblem("PerServing", false)).toMatch(/^Пересчитайте значения на 100 г/);
  });

  test("an unknown basis of the server is treated as unknown", () => {
    expect(labelText.basisOf(draft({ basis: "Per100Grams" }))).toBe("Per100Grams");
    expect(labelText.basisOf(draft({ basis: "PerPiece" }))).toBe("Unknown");
  });

  test("calories that disagree with the macros are pointed out, missing numbers are not", () => {
    expect(labelText.valuesDisagree(draft())).toBe(false);
    expect(labelText.valuesDisagree(draft({ calories: 900, proteinGrams: 10, fatGrams: 20, carbohydratesGrams: 5 }))).toBe(true);
    // within 25 kcal or a fifth of the energy is a rounding of the label
    expect(labelText.valuesDisagree(draft({ calories: 100, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 19 }))).toBe(false);
    expect(labelText.valuesDisagree(draft({ calories: null }))).toBe(false);
  });

  test.each([
    [new NetworkError(), "Нет подключения к интернету. Проверьте подключение и повторите или заполните продукт вручную.", true],
    [problem(502, "external_service_failed"), "Сервис распознавания сейчас не отвечает. Повторите позже или заполните продукт вручную.", true],
    [problem(504, "external_service_timeout"), "Сервис распознавания сейчас не отвечает. Повторите позже или заполните продукт вручную.", true],
    [problem(503, "ai_rate_limited", 42), "Сервис распознавания занят. Повторите через 42 с.", true],
    [problem(429, "too_many_requests", 7), "Слишком много запросов подряд. Повторите через 7 с.", true],
    [problem(503, "service_unavailable"), labelText.unavailable, false],
    [problem(400, "validation_failed"), labelText.unreadablePhoto, false],
  ])("a failed recognition says what to do next", (error, message, canRetry) => {
    expect(labelText.failure(error)).toEqual({ message, canRetry });
  });
});
