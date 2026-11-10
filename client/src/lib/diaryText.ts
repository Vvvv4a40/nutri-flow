import type { components } from "../api/schema";
import { ApiException } from "../api/errors";
import { addDays, parseIsoDate } from "./dates";
import * as nutritionText from "./nutritionText";

type Nutrition = components["schemas"]["NutritionResponse"];
export type MealEntry = components["schemas"]["MealEntryResponse"];

// texts of the diary screen, as MainPage.Diary.cs builds them on android
export const loadFailed = "Данные не удалены. Нажмите «Повторить»; если не поможет, перезапустите NutriFlow.";

const dayAndMonth = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });
const weekdayDayAndMonth = new Intl.DateTimeFormat("ru-RU", { weekday: "short", day: "numeric", month: "long" });

function localDate(iso: string): Date {
  const date = parseIsoDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  return date;
}

export function dateLabel(date: string, today: string): string {
  const day = localDate(date);
  if (date === today) return `Сегодня, ${dayAndMonth.format(day)}`;
  if (date === addDays(today, -1)) return `Вчера, ${dayAndMonth.format(day)}`;
  return weekdayDayAndMonth.format(day);
}

// the goal is saved for its date, later days without their own goal take it over
export function goalScope(date: string): string {
  return `Действует с ${dayAndMonth.format(localDate(date))} и в следующие дни, пока не зададите другую.`;
}

// a goal of zero calories is no goal: the arc and the tiles show what was eaten
export function effectiveGoal(goal: Nutrition | null | undefined): Nutrition | null {
  return goal !== null && goal !== undefined && goal.calories > 0 ? goal : null;
}

export interface DiaryHeadline {
  value: string;
  caption: string;
  spoken: string;
  exceeded: boolean;
}

export function headline(consumed: Nutrition, goal: Nutrition | null | undefined): DiaryHeadline {
  const target = effectiveGoal(goal);
  if (target === null) {
    return {
      value: nutritionText.kilocalories(consumed.calories),
      caption: "ккал съедено",
      spoken: `Съедено ${nutritionText.amount(consumed.calories)} килокалорий`,
      exceeded: false,
    };
  }

  const difference = nutritionText.tidy(target.calories - consumed.calories);
  return difference >= 0
    ? {
        value: nutritionText.kilocalories(difference),
        caption: "ккал осталось",
        spoken: `Осталось ${nutritionText.amount(difference)} килокалорий`,
        exceeded: false,
      }
    : {
        value: `+${nutritionText.kilocalories(-difference)}`,
        caption: "ккал сверх цели",
        spoken: `Сверх цели ${nutritionText.amount(-difference)} килокалорий`,
        exceeded: true,
      };
}

export interface MacroProgressText {
  amount: string;
  goal: string;
  excess: string | null;
  description: string;
}

export function macro(name: string, consumed: number, goal: number | null | undefined): MacroProgressText {
  const amount = nutritionText.macroAmount(consumed);
  let description = `${name}: съедено ${amount} граммов. ${goal === null || goal === undefined ? "Цель не задана" : `Цель ${nutritionText.macroAmount(goal)} граммов`}`;
  let excess: string | null = null;
  if (goal !== null && goal !== undefined && nutritionText.tidy(consumed - goal) > 0) {
    const over = nutritionText.macroAmount(consumed - goal);
    // less than half a gram over reads as «+0», which says nothing
    if (over !== "0") {
      excess = `+${over}`;
      description += `. Превышение на ${over} граммов`;
    }
  }

  return {
    amount,
    goal: goal === null || goal === undefined ? " г" : ` / ${nutritionText.macroAmount(goal)} г`,
    excess,
    description,
  };
}

export function plural(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const word = lastTwo >= 11 && lastTwo <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many;
  return `${String(count)} ${word}`;
}

export function entriesSummary(entries: readonly MealEntry[]): string {
  const calories = entries.reduce((sum, entry) => sum + entry.nutrition.calories, 0);
  return `${plural(entries.length, "запись", "записи", "записей")} · ${nutritionText.kilocalories(calories)} ккал`;
}

// «≈» marks an estimate and «?» unknown quality next to the calories of an entry
export function entryCalories(entry: MealEntry): string {
  const mark = entry.quality === "Estimated" ? "≈ " : entry.quality === "Exact" || entry.quality === "Verified" ? "" : "? ";
  return `${mark}${nutritionText.kilocalories(entry.nutrition.calories)} ккал`;
}

export function entryDescription(entry: MealEntry): string {
  return `${entry.name}. ${nutritionText.amount(entry.weightInGrams)} граммов. ${nutritionText.spokenNutrition(entry.nutrition)}. ${nutritionText.quality(entry.quality)}`;
}

export function entryActionsTitle(entry: MealEntry): string {
  return `${entry.name} · ${nutritionText.amount(entry.weightInGrams)} г\n${nutritionText.quality(entry.quality)}`;
}

export const weightError = "Введите вес в граммах больше нуля, например 150.";
export const caloriesError = "Введите калории больше нуля, например 2000.";

// what the user is told when the server refuses to change or delete an entry: an entry edited on another device has
// another revision, and a deleted one is gone. the dialog shows the message of an Error written in Russian as it is
export function entryChangeFailure(error: unknown): unknown {
  if (!(error instanceof ApiException)) return error;
  if (error.code === "precondition_failed") {
    return new Error("Запись изменили на другом устройстве. Дневник обновлён: проверьте запись и повторите.");
  }
  if (error.code === "not_found") return new Error("Эта запись уже удалена. Дневник обновлён.");
  return error;
}
