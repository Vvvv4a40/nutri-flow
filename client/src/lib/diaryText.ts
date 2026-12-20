import type { components } from "../api/schema";
import { ApiException } from "../api/errors";
import { addDays, calendarDay, lastDate, parseIsoDate } from "./dates";
import * as nutritionText from "./nutritionText";
import { dayState, effectiveGoal as wheelGoal, type DayState } from "./wheelGeometry";

type Nutrition = components["schemas"]["NutritionResponse"];
export type MealEntry = components["schemas"]["MealEntryResponse"];

// texts of the diary screen
export const loadFailed = "Данные на месте. Проверьте подключение к интернету и нажмите «Повторить».";

function localDate(iso: string): Date {
  const date = parseIsoDate(iso);
  if (date === null) throw new Error(`Not a date: ${iso}`);
  return date;
}

export function dateLabel(date: string, today: string): string {
  const label = calendarDay(date, today);
  if (date === today) return `Сегодня, ${label}`;
  if (date === addDays(today, -1)) return `Вчера, ${label}`;
  return `${weekDay(date).weekday}, ${label}`;
}

export const weekLabel = "Дни дневника";
const shortWeekday = new Intl.DateTimeFormat("ru-RU", { weekday: "short" });

export function weekDay(iso: string) {
  const date = localDate(iso);
  return { weekday: shortWeekday.format(date), number: date.getDate() };
}

const lastWeekStart = addDays(lastDate, -6);

export function weekDates(selected: string, today: string): string[] {
  const recentStart = addDays(today, -5);
  const tomorrow = addDays(today, 1);
  const preferred = selected >= recentStart && selected <= tomorrow
    ? recentStart
    : addDays(selected, -((localDate(selected).getDay() + 6) % 7));
  const start = preferred > lastWeekStart ? lastWeekStart : preferred;
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

export function diaryTitle(date: string, today: string): string {
  if (date === today) return "Сегодня";
  if (date === addDays(today, -1)) return "Вчера";
  if (date === addDays(today, 1)) return "Завтра";
  return calendarDay(date, today);
}

export const calendarLabel = (date: string, today: string) => `Открыть календарь, ${dateLabel(date, today)}`;
export const composerPrompt = "Что вы съели?";
export const draftDateLabel = (date: string, selected: string) => `Запись за ${calendarDay(date, selected)}`;
export const continueCapture = "Продолжить ввод";
export const composerActions = { barcode: "Штрихкод", label: "Этикетка", dishes: "Сохранённое блюдо", submit: "Разобрать описание" } as const;
export const diaryEntriesTitle = (date: string, today: string) => date === today
  ? "Съедено сегодня"
  : date === addDays(today, -1) ? "Съедено вчера" : `Записи за ${calendarDay(date, today)}`;

// the goal is saved for its date, later days without their own goal take it over
export function goalScope(date: string, today: string): string {
  return `Действует с ${calendarDay(date, today)} и в следующие дни, пока не зададите другую.`;
}

// a goal of zero calories is no goal: the wheel shows what was eaten
export const effectiveGoal = wheelGoal;

export interface DiaryHeadline {
  state: DayState;
  caption: string;
  value: string;
  spoken: string;
}

const spokenUnits = new Intl.PluralRules("ru");

function unit(amount: string, one: string, few: string, many: string): string {
  const form = spokenUnits.select(Number(amount.replace(",", ".")));
  return `${amount} ${form === "one" ? one : form === "many" ? many : few}`;
}

const spokenCalories = (value: number) => unit(nutritionText.amount(value), "килокалория", "килокалории", "килокалорий");
const spokenGrams = (amount: string) => unit(amount, "грамм", "грамма", "граммов");

// the centre of the wheel. shown is the calories of the frame while the number counts along its line; the spoken
// text always tells the values of the day. without a goal the number is what was eaten, with one it is what is left
// or the excess, and the plan done shows what was eaten
export function headline(consumed: Nutrition, goal: Nutrition | null | undefined, shown = consumed.calories): DiaryHeadline {
  const target = effectiveGoal(goal);
  const state = dayState(consumed, goal);
  if (target === null) {
    return {
      state,
      caption: "Съедено, ккал",
      value: nutritionText.kilocalories(shown),
      spoken: `Съедено ${spokenCalories(consumed.calories)}`,
    };
  }

  const left = nutritionText.tidy(target.calories - consumed.calories);
  switch (state) {
    case "over":
      return {
        state,
        caption: "Сверх цели",
        value: `+${nutritionText.kilocalories(Math.max(0, nutritionText.tidy(shown - target.calories)))}`,
        spoken: `Сверх цели ${spokenCalories(-left)}`,
      };
    case "done":
      return {
        state,
        caption: "План выполнен",
        value: nutritionText.kilocalories(shown),
        spoken: `План выполнен: съедено ${nutritionText.amount(consumed.calories)} из ${nutritionText.amount(target.calories)} килокалорий`,
      };
    default:
      return {
        state,
        caption: "Осталось",
        value: nutritionText.kilocalories(Math.max(0, nutritionText.tidy(target.calories - shown))),
        spoken: `Осталось ${spokenCalories(left)}`,
      };
  }
}

export interface GoalAction {
  text: string;
  description: string;
}

// the wheel is the way into the goal; the spoken name starts with the visible text so voice control finds it
export function goalAction(goal: Nutrition | null | undefined): GoalAction {
  const target = effectiveGoal(goal);
  if (target === null) return { text: "Задать цель", description: "Задать цель" };
  const amount = `${nutritionText.kilocalories(target.calories)}\u00a0ккал`;
  return { text: `цель ${amount}`, description: `Цель ${amount}. Изменить цель` };
}

export const goalHint = "Калории и доли белков, жиров и углеводов";
export const summaryLabel = "Итоги дня";
export const nutrientsLabel = "Белки, жиры и углеводы";
export const nutrientNames = { protein: "Белки", fat: "Жиры", carbs: "Углеводы" } as const;
export function weekProgress(shares: ReadonlyArray<{ tone: keyof typeof nutrientNames; fraction: number }>): string {
  return shares.map(({ tone, fraction }) => `${nutrientNames[tone]} ${String(Math.round(fraction * 100))} %`).join(", ") + " от цели";
}
export const smallNutrientExcess = "Перебор < 0,5 г";

export interface MacroProgressText {
  amount: string;
  goal: string;
  excess: string | null;
  description: string;
}

export function macro(name: string, consumed: number, goal: number | null | undefined): MacroProgressText {
  const amount = nutritionText.macroAmount(consumed);
  let description = `${name}: съедено ${spokenGrams(amount)}. ${goal === null || goal === undefined ? "Цель не задана" : `Цель ${spokenGrams(nutritionText.macroAmount(goal))}`}`;
  let excess: string | null = null;
  if (goal !== null && goal !== undefined && nutritionText.tidy(consumed - goal) > 0) {
    const over = nutritionText.macroAmount(consumed - goal);
    // less than half a gram over reads as «+0», which says nothing
    if (over !== "0") {
      excess = `+${over}`;
      description += `. Превышение на ${unit(over, "грамм", "грамма", "граммов")}`;
    } else {
      description += ". Превышение менее половины грамма";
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
export function entryCalories(entry: MealEntry, showUnit = true): string {
  const mark = entry.quality === "Estimated" ? "≈ " : entry.quality === "Exact" || entry.quality === "Verified" ? "" : "? ";
  return `${mark}${nutritionText.kilocalories(entry.nutrition.calories)}${showUnit ? " ккал" : ""}`;
}

export function entryWeight(entry: MealEntry): string {
  return `${nutritionText.amount(entry.weightInGrams)}\u00a0г${entry.quality === "Estimated" ? ", оценка" : ""}`;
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
