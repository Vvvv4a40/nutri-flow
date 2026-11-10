import { describe, expect, test } from "vitest";
import { ApiException } from "../api/errors";
import {
  dateLabel, effectiveGoal, entriesSummary, entryActionsTitle, entryCalories, entryChangeFailure, entryDescription,
  goalScope, headline, macro, plural, type MealEntry,
} from "./diaryText";

const today = "2026-11-02";

describe("diaryText", () => {
  test("a date names today and yesterday and shortens other days", () => {
    expect(dateLabel(today, today)).toBe("Сегодня, 2 ноября");
    expect(dateLabel("2026-11-01", today)).toBe("Вчера, 1 ноября");
    expect(dateLabel("2026-10-31", today)).toBe("сб, 31 октября");
    expect(dateLabel("2026-11-03", today)).toBe("вт, 3 ноября");
  });

  test("the goal form says the goal carries over", () => {
    expect(goalScope(today)).toBe("Действует с 2 ноября и в следующие дни, пока не зададите другую.");
  });

  test("the centre of the arc shows what is left or the excess", () => {
    const eaten = { calories: 1240.4, proteinGrams: 60, fatGrams: 40, carbohydratesGrams: 150 };

    // ru-RU groups digits with a no-break space
    expect(headline(eaten, null)).toEqual({
      value: "1 240",
      caption: "ккал съедено",
      spoken: "Съедено 1240,4 килокалорий",
      exceeded: false,
    });
    expect(headline(eaten, { calories: 2000, proteinGrams: 150, fatGrams: 67, carbohydratesGrams: 200 })).toEqual({
      value: "760",
      caption: "ккал осталось",
      spoken: "Осталось 759,6 килокалорий",
      exceeded: false,
    });
    expect(headline(eaten, { calories: 1000, proteinGrams: 75, fatGrams: 33, carbohydratesGrams: 100 })).toEqual({
      value: "+240",
      caption: "ккал сверх цели",
      spoken: "Сверх цели 240,4 килокалорий",
      exceeded: true,
    });
    const thousand = { calories: 1000, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };
    expect(headline(thousand, thousand)).toEqual({ value: "0", caption: "ккал осталось", spoken: "Осталось 0 килокалорий", exceeded: false });
  });

  test("the centre of the arc follows decimal arithmetic, not floating point noise", () => {
    const eaten = (calories: number) => ({ calories, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 });

    expect(headline(eaten(1000.6), eaten(2000.1)).value).toBe("1 000");
    // 0.1 + 0.2 is 0.30000000000000004 in floating point and exactly 0.3 in decimal: the goal is reached, not exceeded
    expect(headline(eaten(0.1 + 0.2), eaten(0.3))).toMatchObject({ value: "0", caption: "ккал осталось", exceeded: false });
  });

  test("a goal of zero calories counts as no goal", () => {
    const zero = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };

    expect(effectiveGoal(zero)).toBeNull();
    expect(effectiveGoal(null)).toBeNull();
    expect(headline({ ...zero, calories: 300 }, zero).caption).toBe("ккал съедено");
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
      description: "Углеводы: съедено 32 граммов. Цель 9 граммов. Превышение на 23 граммов",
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
