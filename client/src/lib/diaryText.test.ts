import { describe, expect, test } from "vitest";
import { ApiException } from "../api/errors";
import {
  dateLabel, diaryTitle, draftDateLabel, effectiveGoal, entriesSummary, entryActionsTitle, entryCalories, entryChangeFailure, entryDescription,
  goalAction, goalScope, headline, macro, plural, weekDates, weekDay, type MealEntry,
} from "./diaryText";

const today = "2026-11-02";

describe("diaryText", () => {
  test("the diary keeps the recent window and anchors older dates to their week", () => {
    expect(weekDates("2026-11-16", "2026-11-21")).toEqual([
      "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22",
    ]);
    expect(weekDates("2026-01-01", "2026-11-21")).toEqual([
      "2025-12-29", "2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04",
    ]);
    expect(weekDay("2026-11-21")).toMatchObject({ number: 21 });
    expect(diaryTitle("2026-11-22", "2026-11-21")).toBe("Завтра");
  });
  test.each(["0001-01-01", "9999-12-31"])("keeps seven different calendar days at %s", date => {
    const days = weekDates(date, today);
    expect(new Set(days).size).toBe(7);
    expect(days).toContain(date);
    expect(days.map(weekDay)).toHaveLength(7);
  });

  test("a date names today and yesterday and shortens other days", () => {
    expect(dateLabel(today, today)).toBe("Сегодня, 2 ноября");
    expect(dateLabel("2026-11-01", today)).toBe("Вчера, 1 ноября");
    expect(dateLabel("2026-10-31", today)).toBe("сб, 31 октября");
    expect(dateLabel("2026-11-03", today)).toBe("вт, 3 ноября");
  });

  test("the goal form says the goal carries over", () => {
    expect(goalScope(today, today)).toBe("Действует с 2 ноября и в следующие дни, пока не зададите другую.");
  });

  test("the same calendar day in different years is unambiguous", () => {
    expect(diaryTitle("2025-11-02", today)).toBe("2 ноября 2025");
    expect(draftDateLabel("2025-11-02", today)).toBe("Запись за 2 ноября 2025");
    expect(goalScope("2025-11-02", today)).toContain("2 ноября 2025");
  });

  test("the centre of the wheel shows what is left, the excess or the plan done", () => {
    const eaten = { calories: 1240.4, proteinGrams: 60, fatGrams: 40, carbohydratesGrams: 150 };

    // ru-RU groups digits with a no-break space
    expect(headline(eaten, null)).toEqual({
      state: "none",
      caption: "Съедено, ккал",
      value: "1\u00a0240",
      spoken: "Съедено 1240,4 килокалории",
    });
    expect(headline(eaten, { calories: 2000, proteinGrams: 150, fatGrams: 67, carbohydratesGrams: 200 })).toEqual({
      state: "normal",
      caption: "Осталось",
      value: "760",
      spoken: "Осталось 759,6 килокалории",
    });
    expect(headline(eaten, { calories: 1000, proteinGrams: 75, fatGrams: 33, carbohydratesGrams: 100 })).toEqual({
      state: "over",
      caption: "Сверх цели",
      value: "+240",
      spoken: "Сверх цели 240,4 килокалории",
    });
    expect(headline(eaten, { calories: 1250, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 })).toEqual({
      state: "done",
      caption: "План выполнен",
      value: "1\u00a0240",
      spoken: "План выполнен: съедено 1240,4 из 1250 килокалорий",
    });
  });

  test("the number counts along its line while the spoken text keeps the day", () => {
    const eaten = { calories: 2510, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };
    const goal = { calories: 2200, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };

    expect(headline(eaten, goal, 0)).toMatchObject({ value: "+0", spoken: "Сверх цели 310 килокалорий" });
    expect(headline(eaten, goal, 2400)).toMatchObject({ value: "+200" });
    expect(headline({ ...eaten, calories: 1354 }, goal, 0)).toMatchObject({ value: "2\u00a0200", spoken: "Осталось 846 килокалорий" });
    expect(headline({ ...eaten, calories: 1354 }, goal, 677)).toMatchObject({ value: "1\u00a0523" });
  });

  test("the centre of the wheel follows decimal arithmetic, not floating point noise", () => {
    const eaten = (calories: number) => ({ calories, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 });

    expect(headline(eaten(1000.6), eaten(2000.1)).value).toBe("1\u00a0000");
    // 0.1 + 0.2 is 0.30000000000000004 in floating point and exactly 0.3 in decimal: the plan is done, not exceeded
    expect(headline(eaten(0.1 + 0.2), eaten(0.3))).toMatchObject({ value: "0", state: "done" });
  });

  test("a goal of zero calories counts as no goal", () => {
    const zero = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };

    expect(effectiveGoal(zero)).toBeNull();
    expect(effectiveGoal(null)).toBeNull();
    expect(headline({ ...zero, calories: 300 }, zero).caption).toBe("Съедено, ккал");
    expect(goalAction(zero)).toEqual({ text: "Задать цель", description: "Задать цель" });
  });

  test("the way into the goal starts with its visible text", () => {
    const action = goalAction({ calories: 2200, proteinGrams: 140, fatGrams: 73, carbohydratesGrams: 245 });
    expect(action).toEqual({ text: "цель 2\u00a0200\u00a0ккал", description: "Цель 2\u00a0200\u00a0ккал. Изменить цель" });
    expect(action.description.toLowerCase().startsWith(action.text)).toBe(true);
  });

  test("macro bars say the goal and a visible excess", () => {
    expect(macro("Белки", 45.2, null)).toEqual({ amount: "45", goal: " г", excess: null, description: "Белки: съедено 45 граммов. Цель не задана" });
    expect(macro("Белки", 45.2, 120)).toEqual({
      amount: "45",
      goal: " / 120 г",
      excess: null,
      description: "Белки: съедено 45 граммов. Цель 120 граммов",
    });
    expect(macro("Углеводы", 32, 9)).toEqual({
      amount: "32",
      goal: " / 9 г",
      excess: "+23",
      description: "Углеводы: съедено 32 грамма. Цель 9 граммов. Превышение на 23 грамма",
    });
    // under half a gram over rounds to «+0», which is not worth a red mark
    expect(macro("Жиры", 40.3, 40).excess).toBeNull();
    // a goal reached exactly is no excess, whatever floating point makes of 0.1 + 0.2
    expect(macro("Жиры", 0.1 + 0.2, 0.3).excess).toBeNull();
  });

  test.each([
    [1, "1 запись"],
    [2, "2 записи"],
    [4, "4 записи"],
    [5, "5 записей"],
    [11, "11 записей"],
    [14, "14 записей"],
    [21, "21 запись"],
    [22, "22 записи"],
    [112, "112 записей"],
  ])("%i entries read %j", (count, expected) => {
    expect(plural(count, "запись", "записи", "записей")).toBe(expected);
  });

  test("the summary of entries adds calories the way decimal does", () => {
    const entry = (calories: number): MealEntry => ({
      name: "Еда",
      weightInGrams: 100,
      nutrition: { calories, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 },
      quality: "Exact",
      id: 1,
      revision: 0,
    });

    expect(entriesSummary([entry(150.1), entry(150.2), entry(150.2)])).toBe("3 записи · 451 ккал");
  });

  test("an entry row marks estimates and speaks nutrition in words", () => {
    const estimated: MealEntry = {
      name: "Овсянка",
      weightInGrams: 200.5,
      nutrition: { calories: 176.44, proteinGrams: 6, fatGrams: 3.4, carbohydratesGrams: 30.1 },
      quality: "Estimated",
      id: 7,
      revision: 2,
    };
    const exact = { ...estimated, quality: "Exact" };
    const unknown = { ...estimated, quality: "Unknown" };

    expect(entryCalories(estimated)).toBe("≈ 176 ккал");
    expect(entryCalories(exact)).toBe("176 ккал");
    expect(entryCalories(unknown)).toBe("? 176 ккал");
    expect(entryDescription(estimated)).toBe("Овсянка. 200,5 граммов. 176,44 килокалорий, белки 6, жиры 3, углеводы 30 граммов. оценочные данные");
    expect(entryActionsTitle(estimated)).toBe("Овсянка · 200,5 г\nоценочные данные");
    expect(entriesSummary([estimated, exact])).toBe("2 записи · 353 ккал");
  });

  test("a refused change of an entry says what happened in Russian", () => {
    const problem = (status: number, code: string) => new ApiException(status, code, null, "english detail", {}, null);

    expect(entryChangeFailure(problem(412, "precondition_failed"))).toEqual(
      new Error("Запись изменили на другом устройстве. Дневник обновлён: проверьте запись и повторите."),
    );
    expect(entryChangeFailure(problem(404, "not_found"))).toEqual(new Error("Эта запись уже удалена. Дневник обновлён."));
    const other = problem(500, "internal_error");
    expect(entryChangeFailure(other)).toBe(other);
  });
});
