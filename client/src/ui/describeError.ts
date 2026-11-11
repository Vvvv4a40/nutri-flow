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

function isRussian(text: string): boolean {
  return /[А-яЁё]/.test(text);
}
