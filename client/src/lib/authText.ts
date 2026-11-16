import { ApiException } from "../api/errors";

// texts of the sign-in screens; the server says the same in its russian detail, the client chooses by the code

export const tagline = "Опишите еду своими словами — калории и БЖУ посчитаются по весу.";
export const expired = "Войдите снова: вход устарел. Набранный текст сохранён.";
export const invalidCredentials = "Неверная почта или пароль.";
export const lockedOut = "Слишком много попыток. Повторите через 15 минут.";
export const emailSent = "Если почта подходит, письмо уже отправлено. Проверьте также папку «Спам».";
export const invalidInvite = "Код не подошёл. Проверьте его или попросите новый.";
export const linkExpired = "Ссылка устарела. Запросите новое письмо.";
export const passwordIncorrect = "Неверный пароль.";
export const emailMissing = "Введите почту, например name@example.com.";
export const passwordMissing = "Введите пароль.";
export const passwordTooShort = "Пароль должен быть не короче 10 символов.";
export const inviteMissing = "Введите код приглашения: его пришлёт тот, кто вас пригласил.";
export const consentMissing = "Чтобы создать аккаунт, согласитесь с политикой конфиденциальности.";
export const deleteQuestion =
  "Удалить аккаунт и дневник? Это нельзя отменить. Добавленные продукты останутся в общей базе без вашего имени.";

// a link from an email opens in the browser, while an app on the home screen keeps its own sign-in (iPhone)
export const installedAppHint =
  "Если NutriFlow установлен на экран «Домой», откройте его оттуда и войдите в нём: у приложения вход отдельный от браузера.";

export const notConfirmed = (email: string) => `Сначала подтвердите почту. Письмо отправлено на ${email}.`;

export const operatorUnavailable = "Не удалось загрузить сведения об операторе. Обновите страницу.";
export const operatorLine = (name: string, contact: string) =>
  `Оператор данных: ${name}. По любым вопросам о ваших данных и для их удаления пишите: ${contact}.`;
export const hostingLine = (country: string) => `Расположение сервера и резервных копий: ${country}.`;

export const minimumPasswordLength = 10;

export function checkEmail(email: string): string | null {
  const trimmed = email.trim();
  return trimmed === "" || !/^[^\s@]+@[^\s@]+$/.test(trimmed) ? emailMissing : null;
}

export function checkNewPassword(password: string): string | null {
  return password.length < minimumPasswordLength ? passwordTooShort : null;
}

export function hasCode(error: unknown, ...codes: string[]): error is ApiException {
  return error instanceof ApiException && codes.includes(error.code);
}

// the first message of a field from a validation problem of the server
export function fieldError(error: unknown, field: string): string | null {
  if (!(error instanceof ApiException) || error.code !== "validation_failed") return null;
  return error.errors[field]?.[0] ?? null;
}

export type AuthLink = { kind: "confirm" | "reset"; userId: string; token: string };

// the address an email link opened: /confirm-email or /reset-password with the account and the token
export function readLink(pathname: string, search: string): AuthLink | null {
  const kind = pathname === "/confirm-email" ? "confirm" : pathname === "/reset-password" ? "reset" : null;
  if (kind === null) return null;
  const query = new URLSearchParams(search);
  const userId = query.get("user") ?? "";
  const token = query.get("token") ?? "";
  return { kind, userId, token };
}
