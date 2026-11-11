import type { LabelDraft } from "../api/media";
import { mediaFailure, type MediaFailure } from "./captureText";

// texts of the label photo and the rules of its product (LabelText of the blazor client).
// the server keeps a label product as checked data, so the values are saved only after the user checked them
export const unreadablePhoto = "Не удалось прочитать фото. Сфотографируйте этикетку ещё раз или выберите другое фото.";
export const unavailable = "Распознавание этикеток сейчас недоступно. Заполните продукт вручную по упаковке.";
export const manualReason = "Этикетка не распознана. Перенесите значения с упаковки сами.";
export const checkedTitle = "Значения сверены с этикеткой";
export const disagree =
  "Калории не сходятся с белками, жирами и углеводами: похоже, какая-то цифра прочитана неверно. Сверьте внимательно.";

export const tips: readonly string[] = [
  "Только таблица КБЖУ, почти во весь кадр: мелкий текст на фото всей упаковки не прочитается",
  "Резко и без бликов, упаковка не смята",
  "Видно, на 100 г или на порцию указаны значения",
];

export type Basis = "Per100Grams" | "Per100Milliliters" | "PerServing" | "Unknown";

export function basisOf(draft: LabelDraft): Basis {
  return draft.basis === "Per100Grams" || draft.basis === "Per100Milliliters" || draft.basis === "PerServing" ? draft.basis : "Unknown";
}

export function failure(error: unknown): MediaFailure {
  return mediaFailure(error, "заполните продукт вручную", unreadablePhoto, unavailable);
}

// all numbers are there, but they cannot all be true (NutritionPlausibility.MacrosMatchCalories)
export function valuesDisagree(draft: LabelDraft): boolean {
  const { calories, proteinGrams, fatGrams, carbohydratesGrams } = draft;
  if (calories === null || proteinGrams === null || fatGrams === null || carbohydratesGrams === null) return false;
  const difference = Math.abs(calories - (proteinGrams * 4 + fatGrams * 9 + carbohydratesGrams * 4));
  return difference > Math.max(25, calories * 0.2);
}

export function basis(value: Basis): string {
  switch (value) {
    case "Per100Grams":
      return "на 100 г";
    case "Per100Milliliters":
      return "на 100 мл";
    case "PerServing":
      return "на порцию";
    default:
      return "с этикетки";
  }
}

export function note(value: Basis): string {
  switch (value) {
    case "Per100Grams":
      return "Распознаны значения на 100 г. Сверьте каждое поле с упаковкой.";
    case "Unknown":
      return "Не удалось определить, на 100 г или на порцию указаны значения. Проверьте на упаковке и при необходимости пересчитайте на 100 г.";
    default:
      return `На этикетке значения ${basis(value)}. Пересчитайте их на 100 г перед сохранением: сохраняются только значения на 100 г.`;
  }
}

// stays true while the numbers under it are not yet per 100 g
export function valuesTitle(value: Basis): string {
  switch (value) {
    case "Per100Grams":
      return "Пищевая ценность на 100 г";
    case "Unknown":
      return "Значения с этикетки — проверьте, что они на 100 г";
    default:
      return `Значения ${basis(value)} — пересчитайте на 100 г`;
  }
}

export function checkedHint(value: Basis): string {
  return value === "Per100Grams" ? "Отметьте, когда сверите каждое значение с упаковкой" : "Они пересчитаны и указаны на 100 г";
}

// numbers per a serving or per 100 ml would count as per 100 g; unchecked numbers would pass for checked ones
export function checkProblem(value: Basis, isChecked: boolean): string | null {
  if (isChecked) return null;
  return value === "Per100Grams"
    ? "Сверьте значения с упаковкой и отметьте, что они сверены."
    : "Пересчитайте значения на 100 г и отметьте, что они сверены.";
}
