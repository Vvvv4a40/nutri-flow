import { describe, expect, test } from "vitest";
import type { AdminProduct, Invite } from "../api/admin";
import * as adminText from "./adminText";

const product: AdminProduct = {
  id: 12,
  name: "Творог 5%",
  barcode: "4600000000017",
  calories: 121,
  proteinGrams: 17,
  fatGrams: 5,
  carbohydratesGrams: 1.8,
  sourceKind: "ManualInput",
  dataQuality: "Unknown",
  sourceName: "Manual input",
  status: "Hidden",
  wrongNutritionReports: 2,
  notFoodReports: 0,
  duplicateReports: 1,
  lastReportAtUtc: "2026-11-15T10:00:00Z",
  userCount: 3,
  createdAtUtc: "2026-11-14T10:00:00Z",
};

const invite: Invite = {
  id: 1,
  code: "ABCD-EFGH",
  maxUses: 2,
  usedCount: 1,
  expiresAtUtc: "2026-11-29T12:00:00Z",
  note: null,
  isDisabled: false,
  createdAtUtc: "2026-11-15T12:00:00Z",
};

describe("adminText", () => {
  test("a product shows only the reasons someone reported and its number, barcode and users", () => {
    expect(adminText.reports(product)).toEqual(["Неверные КБЖУ: 2", "Дубль: 1"]);
    expect(adminText.details(product)).toBe("№ 12 · штрихкод 4600000000017 · у 3 пользователей");
    expect(adminText.details({ ...product, barcode: null, userCount: 1 })).toBe("№ 12 · у 1 пользователя");
  });

  test.each([
    ["Active", ["Скрыть", "Удалить"]],
    ["Hidden", ["Восстановить", "Удалить"]],
    ["Deleted", ["Восстановить"]],
    ["Superseded", []],
  ])("a %s product can be changed by %j", (status, texts) => {
    expect(adminText.actions(status).map(action => action.text)).toEqual(texts);
  });

  test("an invite says whether it still lets someone sign up", () => {
    const now = new Date("2026-11-15T12:00:00Z");
    expect(adminText.inviteUses(invite)).toBe("Регистраций: 1 из 2");
    expect(adminText.inviteState(invite, now)).toEqual({ text: "действует до 29 ноября 2026 г.", active: true });
    expect(adminText.inviteState({ ...invite, usedCount: 2 }, now).text).toBe("использовано");
    expect(adminText.inviteState({ ...invite, isDisabled: true }, now).text).toBe("отключено");
    expect(adminText.inviteState(invite, new Date("2026-11-30T00:00:00Z")).text).toBe("истекло");
  });

  test("a new invite takes the limits of the server and an empty note as none", () => {
    expect(adminText.readInvite({ maxUses: " 3 ", days: "14", note: "  " })).toEqual({ ok: true, maxUses: 3, days: 14, note: null });
    expect(adminText.readInvite({ maxUses: "0", days: "366", note: "x".repeat(201) })).toEqual({
      ok: false,
      errors: {
        maxUses: "Введите число от 1 до 100.",
        days: "Введите число дней от 1 до 365.",
        note: "Заметка — не длиннее 200 символов.",
      },
    });
    expect(adminText.readInvite({ maxUses: "1.5", days: "", note: "" })).toMatchObject({ ok: false });
  });
});
