import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { deleteEntry, refreshDiary } from "../api/diary";
import { ApiException } from "../api/errors";
import { dailyProgressQuery } from "../api/queries";
import { ActionButton, Pressable } from "../components/Buttons";
import { EmptyState } from "../components/Containers";
import { DiaryWeek } from "../components/DiaryCalendar";
import { MealNutrientRing, type Nutrition } from "../components/Nutrition";
import { Caption, Spinner } from "../components/Text";
import { addDays, today } from "../lib/dates";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";
import { useDelayed } from "../ui/useDelayed";
import { useRunner } from "../ui/uiContext";
import { DiarySummary } from "./DiarySummary";
import { EntryForm } from "./EntryForm";
import { GoalForm } from "./GoalForm";

// Don't flash the spinner for a day that loads quickly.
const slowLoadingMs = 250;

// the day: date, the wheel of calories and nutrients, the nutrients against their goals and the entries
export function DiaryScreen({
  date,
  onDateChange,
  onAddFood,
  voiceBusy = false,
  composer,
}: {
  date: string;
  onDateChange: (date: string) => void;
  onAddFood: () => void;
  voiceBusy?: boolean;
  composer?: ReactNode;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  // The calendar changes immediately. Entries and actions must always belong to its selected date.
  const progress = useQuery(dailyProgressQuery(date));
  const day = progress.data;
  const [editing, setEditing] = useState<diaryText.MealEntry | null>(null);
  const [editingGoal, setEditingGoal] = useState<{ date: string; goal: Nutrition | null } | null>(null);
  const entriesRegion = useRef<HTMLDivElement>(null);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const focusEntries = useRef(false);

  const loading = day === undefined && (progress.isPending || progress.isFetching);
  const slow = useDelayed(loading, slowLoadingMs);

  // the row that opened the sheet is gone after a deletion, so the entries region takes the focus
  useEffect(() => {
    if (!focusEntries.current) return;
    focusEntries.current = false;
    entriesRegion.current?.focus();
  });

  const refresh = () => refreshDiary(client);

  const entryActions = (entry: diaryText.MealEntry) =>
    runner.run(async () => {
      const action = await runner.choose(diaryText.entryActionsTitle(entry), "Отмена", "Удалить", "Изменить вес");
      if (action === "Изменить вес") {
        setEditing(entry);
      } else if (
        action === "Удалить" &&
        (await runner.confirm(
          "Удалить запись?",
          `${entry.name}, ${nutritionText.amount(entry.weightInGrams)} г. Это нельзя отменить.`,
          "Удалить",
          "Оставить",
          true,
        ))
      ) {
        try {
          await deleteEntry(entry);
        } catch (failure) {
          // the entry is gone already, which is what was asked; a revision conflict still has to be told
          if (!(failure instanceof ApiException && failure.code === "not_found")) {
            const told = diaryText.entryChangeFailure(failure);
            if (told !== failure) await refresh();
            throw told;
          }
        }
        await refresh();
        focusEntries.current = true;
      }
    });

  const failed = progress.isError && !progress.isFetching;
  const now = today();

  return (
    <>
      <DiaryWeek date={date} today={now} onDateChange={onDateChange} selectedRef={selectedDay} />

      {failed ? (
        <div role="alert">
          <EmptyState
            icon="warning"
            title="Не удалось загрузить дневник"
            message={diaryText.loadFailed}
            testId="diary-error"
            action={
              <ActionButton
                text="Повторить"
                testId="diary-retry"
                onClick={() => {
                  selectedDay.current?.focus();
                  void progress.refetch();
                }}
              />
            }
          />
        </div>
      ) : day !== undefined ? (
        <DiarySummary
          consumed={day.consumed}
          goal={day.goal}
          canEditGoal={!voiceBusy}
          onEditGoal={() => { setEditingGoal({ date, goal: day.goal }); }}
          onSwipe={step => { onDateChange(addDays(date, step)); }}
        />
      ) : (
        <div className="nf-loading" role="status" data-testid="diary-loading">
          {slow && <Spinner />}
          <Caption>Загружаю дневник…</Caption>
        </div>
      )}

      {/* Keep the input and microphone mounted while another day loads. */}
      {composer}
      {!failed && day !== undefined && (
        <div className="nf-diary-entries" role="region" aria-label="Записи дня" tabIndex={-1} data-testid="diary-entries-region" ref={entriesRegion}>
          {day.entries.length === 0 ? (
            <EmptyState
              icon="diary"
              title="Пока пусто"
              message="Опишите, что съели, — текстом, голосом или выбрав продукт из каталога."
              testId="diary-empty"
              action={composer === undefined ? <ActionButton text="Записать еду" testId="diary-empty-add" enabled={!voiceBusy} onClick={onAddFood} /> : undefined}
            />
          ) : (
            <>
              <div className="nf-diary-entries__header">
                <h2>{diaryText.diaryEntriesTitle(date, now)}</h2>
                <span className="nf-diary-entries__total" data-testid="diary-entries-summary">{diaryText.entriesSummary(day.entries)}</span>
              </div>
              <ul className="nf-diary-entries__list" role="list" data-testid="diary-entries">
                {day.entries.map(entry => (
                  <li key={entry.id}>
                    <Pressable
                      className="nf-diary-row"
                      description={diaryText.entryDescription(entry)}
                      hint="Изменить вес или удалить запись"
                      testId="diary-entry"
                      enabled={!voiceBusy}
                      onClick={() => entryActions(entry)}
                    >
                      <MealNutrientRing nutrition={entry.nutrition} />
                      <span className="nf-diary-row__text" aria-hidden="true">
                        <span className="nf-diary-row__name">{entry.name}</span>
                        <span className="nf-diary-row__weight">{diaryText.entryWeight(entry)}</span>
                      </span>
                      <span className="nf-diary-row__calories" aria-hidden="true">{diaryText.entryCalories(entry, false)}</span>
                    </Pressable>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {editing !== null && (
        <EntryForm
          entry={editing}
          onSaved={refresh}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}

      {editingGoal !== null && (
        <GoalForm
          date={editingGoal.date}
          goal={editingGoal.goal}
          onSaved={refresh}
          onClose={() => {
            setEditingGoal(null);
          }}
        />
      )}
    </>
  );
}
