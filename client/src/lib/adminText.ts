import type { AdminProduct, Invite, ProductStatus } from "../api/admin";
import type { Tone } from "../components/cx";
import { plural } from "./diaryText";
import * as nutritionText from "./nutritionText";

// texts of the administration page; the people who see it know the catalog, the words stay those of the app

export const reviewEmpty = "Жалоб и расхождений нет. Здесь появятся продукты, на которые пожаловались, и штрихкоды с другими значениями.";
export const searchHint = "Видны продукты во всех статусах, кроме личных версий.";

export function status(value: string): { text: string; tone: Tone } {
  switch (value) {
    case "Active": return { text: "в поиске", tone: "muted" };
    case "Hidden": return { text: "скрыт", tone: "warning" };
    case "Deleted": return { text: "удалён", tone: "danger" };
    case "Superseded": return { text: "заменён точными данными", tone: "muted" };
    default: return { text: value, tone: "muted" };
  }
}

export type StatusAction = { status: ProductStatus; text: string; testId: string };

// what can be done with a product in its status; an estimate replaced by exact data is the catalog's own business
export function actions(value: string): StatusAction[] {
  const restore: StatusAction = { status: "Active", text: "Восстановить", testId: "admin-restore" };
  const hide: StatusAction = { status: "Hidden", text: "Скрыть", testId: "admin-hide" };
  const remove: StatusAction = { status: "Deleted", text: "Удалить", testId: "admin-delete" };
  switch (value) {
    case "Active": return [hide, remove];
    case "Hidden": return [restore, remove];
    case "Deleted": return [restore];
    default: return [];
  }
}

export function reports(product: AdminProduct): string[] {
  return [
    product.wrongNutritionReports > 0 ? `Неверные КБЖУ: ${String(product.wrongNutritionReports)}` : null,
    product.notFoodReports > 0 ? `Не продукт: ${String(product.notFoodReports)}` : null,
    product.duplicateReports > 0 ? `Дубль: ${String(product.duplicateReports)}` : null,
  ].filter(text => text !== null);
}

export function details(product: AdminProduct): string {
  return [
    `№ ${String(product.id)}`,
    product.barcode !== null && product.barcode !== "" ? `штрихкод ${product.barcode}` : null,
    `у ${plural(product.userCount, "пользователя", "пользователей", "пользователей")}`,
  ].filter(text => text !== null).join(" · ");
}

// unrounded: two sets of values that differ by tenths are told apart
export function nutrition(value: { calories: number; proteinGrams: number; fatGrams: number; carbohydratesGrams: number }): string {
  const { amount } = nutritionText;
  return `${amount(value.calories)} ккал · Б ${amount(value.proteinGrams)} · Ж ${amount(value.fatGrams)} · У ${amount(value.carbohydratesGrams)} г на 100 г`;
}

export function deleteTitle(name: string): string {
  return `Удалить «${name}»?`;
}

export const deleteMessage =
  "Продукт исчезнет из поиска у всех, его жалобы и расхождения закроются, штрихкод освободится. Записи дневника не изменятся.";

const date = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });

export function inviteUses(invite: Invite): string {
  return `Регистраций: ${String(invite.usedCount)} из ${String(invite.maxUses)}`;
}

// active: the code still lets someone sign up
export function inviteState(invite: Invite, now: Date): { text: string; active: boolean } {
  if (invite.isDisabled) return { text: "отключено", active: false };
  if (invite.usedCount >= invite.maxUses) return { text: "использовано", active: false };
  if (invite.expiresAtUtc !== null && new Date(invite.expiresAtUtc) <= now) return { text: "истекло", active: false };
  return { text: invite.expiresAtUtc === null ? "действует" : `действует до ${date.format(new Date(invite.expiresAtUtc))}`, active: true };
}

export type InviteInput = { maxUses: string; days: string; note: string };
export type InviteErrors = Partial<Record<keyof InviteInput, string>>;

// the limits of the server: 1–100 uses, 1–365 days, a note up to 200 characters
export type InviteRead =
  | { ok: true; maxUses: number; days: number; note: string | null }
  | { ok: false; errors: InviteErrors };

export function readInvite(input: InviteInput): InviteRead {
  const errors: InviteErrors = {};
  const maxUses = wholeNumber(input.maxUses);
  if (maxUses === null || maxUses < 1 || maxUses > 100) errors.maxUses = "Введите число от 1 до 100.";
  const days = wholeNumber(input.days);
  if (days === null || days < 1 || days > 365) errors.days = "Введите число дней от 1 до 365.";
  const note = input.note.trim();
  if (note.length > 200) errors.note = "Заметка — не длиннее 200 символов.";
  if (Object.keys(errors).length > 0 || maxUses === null || days === null) return { ok: false, errors };
  return { ok: true, maxUses, days, note: note === "" ? null : note };
}

function wholeNumber(text: string): number | null {
  const value = text.trim();
  return /^[0-9]{1,4}$/.test(value) ? Number.parseInt(value, 10) : null;
}
