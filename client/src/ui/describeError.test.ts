import { describe, expect, test } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import { describeError } from "./describeError";

function problem(status: number, code: string, detail: string | null = null, retryAfter: number | null = null) {
  return new ApiException(status, code, null, detail, {}, retryAfter);
}

describe("describeError", () => {
  test("names the next step for a connection problem", () => {
    expect(describeError(new NetworkError())).toBe("Нет подключения к интернету. Проверьте подключение и повторите.");
    expect(describeError(new DOMException("aborted", "AbortError"))).toBe(
      "Запрос отменён или занял слишком много времени. Проверьте подключение и повторите.",
    );
  });

  test("says how long the busy ai provider asks to wait", () => {
    expect(describeError(problem(503, "ai_rate_limited", null, 9))).toBe("Сервис распознавания занят. Повторите через 9 с.");
    expect(describeError(problem(503, "ai_rate_limited"))).toBe("Сервис распознавания занят. Повторите позже.");
  });

  test("says what to do when the daily limit is used up or the own key stops working", () => {
    expect(describeError(problem(429, "ai_quota_exceeded", null, 3600))).toBe(
      "На сегодня лимит закончился, он обновится в полночь по Москве. Можно добавить продукт вручную или указать свой ключ Groq в настройках.",
    );
    expect(describeError(problem(409, "ai_key_rejected"))).toBe(
      "Groq не принял ваш ключ. Проверьте его или удалите, чтобы вернуться к общему лимиту.",
    );
    expect(describeError(problem(409, "ai_key_unreadable"))).toBe(
      "Сохранённый ключ Groq больше не читается. Укажите его заново в настройках или удалите.",
    );
  });

  test("says how long the server's own limit of requests asks to wait", () => {
    expect(describeError(problem(429, "too_many_requests", "Too many requests.", 30))).toBe("Слишком много запросов подряд. Повторите через 30 с.");
    expect(describeError(problem(429, "too_many_requests"))).toBe("Слишком много запросов подряд. Подождите минуту и повторите.");
  });

  test("shows the russian detail of the api and hides the english one", () => {
    expect(describeError(problem(400, "validation_failed", "Введите вес в граммах больше нуля."))).toBe(
      "Введите вес в граммах больше нуля.",
    );
    expect(describeError(problem(404, "meal_session_not_found", "Meal session 'x' was not found."))).toBe(
      "Проверьте введённые данные и повторите.",
    );
    expect(describeError(problem(500, "internal_error", "Object reference not set."))).toBe(
      "Сервер временно недоступен. Попробуйте через минуту.",
    );
  });

  test("keeps own russian messages and replaces the rest", () => {
    expect(describeError(new Error("Выберите продукт из списка."))).toBe("Выберите продукт из списка.");
    expect(describeError(new Error("undefined is not a function"))).toBe("Проверьте введённые данные и повторите.");
    expect(describeError(new DOMException("full", "QuotaExceededError"))).toBe(
      "Не удалось сохранить: в браузере закончилось место. Освободите место на устройстве и повторите.",
    );
  });
});
