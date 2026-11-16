import { ApiException, NetworkError, isAbort } from "../api/errors";

// what a failed action tells the user (UiErrors.Describe of the blazor client): own errors and the russian detail of
// the api say it themselves, everything else gets a next step. texts of one screen live with that screen
export function describeError(error: unknown): string {
  if (isAbort(error)) return "Запрос отменён или занял слишком много времени. Проверьте подключение и повторите.";
  if (error instanceof NetworkError) return "Нет подключения к интернету. Проверьте подключение и повторите.";
  if (error instanceof ApiException) return describeProblem(error);
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "Не удалось сохранить: в браузере закончилось место. Освободите место на устройстве и повторите.";
  }

  if (error instanceof Error && isRussian(error.message)) return error.message;
  // the dialog title already says «Не удалось выполнить действие»
  return "Проверьте введённые данные и повторите.";
}

function describeProblem(error: ApiException): string {
  if (error.code === "ai_rate_limited") {
    return error.retryAfterSeconds === null
      ? "Сервис распознавания занят. Повторите позже."
      : `Сервис распознавания занят. Повторите через ${error.retryAfterSeconds} с.`;
  }

  // the limits and the own key say what to do next; the server sends the same text, this one stays if it does not
  if (error.code === "ai_quota_exceeded") return aiQuotaExceeded;
  if (error.code === "ai_key_rejected") return aiKeyRejected;
  if (error.code === "ai_key_unreadable") return aiKeyUnreadable;

  // the sign-in screen takes over at once; the text is for the moment before it does
  if (error.code === "unauthorized") return "Войдите снова: вход устарел. Набранный текст сохранён.";

  if (error.code === "too_many_requests") {
    return error.retryAfterSeconds === null
      ? "Слишком много запросов подряд. Подождите минуту и повторите."
      : `Слишком много запросов подряд. Повторите через ${String(error.retryAfterSeconds)} с.`;
  }

  if (error.detail !== null && isRussian(error.detail)) return error.detail;
  if (error.status >= 500) return "Сервер временно недоступен. Попробуйте через минуту.";
  return "Проверьте введённые данные и повторите.";
}

export const aiQuotaExceeded =
  "На сегодня лимит закончился, он обновится в полночь по Москве. Можно добавить продукт вручную или указать свой ключ Groq в настройках.";

export const aiKeyRejected = "Groq не принял ваш ключ. Проверьте его или удалите, чтобы вернуться к общему лимиту.";

export const aiKeyUnreadable = "Сохранённый ключ Groq больше не читается. Укажите его заново в настройках или удалите.";

function isRussian(text: string): boolean {
  return /[А-яЁё]/.test(text);
}
