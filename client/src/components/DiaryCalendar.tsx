import { useQueries } from "@tanstack/react-query";
import type { Ref } from "react";
import { dailyProgressQuery } from "../api/queries";
import { firstDate, lastDate, parseIsoDate, today } from "../lib/dates";
import * as diaryText from "../lib/diaryText";
import { svgNumber } from "../lib/wheelGeometry";
import { AppIcon } from "./AppIcon";
import { cx } from "./cx";
import type { Nutrition } from "./Nutrition";

export function DiaryCalendar({ date, onDateChange }: { date: string; onDateChange: (value: string) => void }) {
  return (
    <label className="nf-diary-calendar">
      <AppIcon kind="calendar" size={23} />
      <input
        type="date"
        min={firstDate}
        max={lastDate}
        aria-label={diaryText.calendarLabel(date, today())}
        value={date}
        data-testid="diary-date"
        onChange={event => {
          const next = event.currentTarget.value;
          if (next !== date && parseIsoDate(next) !== null) onDateChange(next);
        }}
      />
    </label>
  );
}

const macros = [
  ["proteinGrams", "protein"],
  ["fatGrams", "fat"],
  ["carbohydratesGrams", "carbs"],
] as const satisfies ReadonlyArray<readonly [keyof Nutrition, string]>;

export function DiaryWeek({ date, today: now, onDateChange, selectedRef }: {
  date: string;
  today: string;
  onDateChange: (value: string) => void;
  selectedRef: Ref<HTMLButtonElement>;
}) {
  const days = diaryText.weekDates(date, now);
  // The selected day is shared with DiaryScreen through the same React Query cache key.
  const progress = useQueries({ queries: days.map(dailyProgressQuery) });
  return (
    <div className="nf-diary-week" role="group" aria-label={diaryText.weekLabel}>
      {days.map((day, index) => {
        const data = progress[index]?.data;
        const target = diaryText.effectiveGoal(data?.goal);
        const label = diaryText.weekDay(day);
        const shares = macros.map(([key, tone]) => {
          const goal = target?.[key] ?? 0;
          const eaten = data?.consumed[key] ?? 0;
          return { tone, fraction: goal > 0 ? Math.min(1, eaten / goal) : 0 };
        });
        return (
          <button
            key={day}
            ref={day === date ? selectedRef : undefined}
            type="button"
            className={cx("nf-diary-week__day", day === date && "nf-diary-week__day--selected")}
            aria-current={day === now ? "date" : undefined}
            aria-pressed={day === date}
            aria-label={diaryText.dateLabel(day, now)}
            aria-description={target === null ? undefined : diaryText.weekProgress(shares)}
            data-testid={`diary-week-${day}`}
            onClick={() => { onDateChange(day); }}
          >
            <span className="nf-diary-week__bars" aria-hidden="true">
              {shares.map(({ tone, fraction }) => (
                  <svg key={tone} viewBox="0 0 28 4" className={`nf-tone-${tone}`} focusable="false">
                    <rect width="28" height="4" rx="2" className="nf-diary-week__track" />
                    <rect width={svgNumber(28 * fraction)} height="4" rx="2" fill="currentColor" />
                  </svg>
              ))}
            </span>
            <span className="nf-diary-week__label" aria-hidden="true"><span>{label.weekday}</span>{" "}<span>{label.number}</span></span>
          </button>
        );
      })}
    </div>
  );
}
