import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { deleteEntry, refreshDiary } from "../api/diary";
import { ApiException } from "../api/errors";
import { dailyProgressQuery } from "../api/queries";
import { ActionButton, IconButton } from "../components/Buttons";
import { EmptyState, Row, RowList } from "../components/Containers";
import { MacroLine, type Nutrition } from "../components/Nutrition";
import { Caption, SectionHeader, Spinner } from "../components/Text";
import { addDays, parseIsoDate, today } from "../lib/dates";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";
import * as palette from "../theme/palette";
import { useDelayed } from "../ui/useDelayed";
import { useRunner } from "../ui/uiContext";
import { DiarySummary } from "./DiarySummary";
import { EntryForm } from "./EntryForm";
import { GoalForm } from "./GoalForm";

// don't flash a spinner for a day that loads quickly
const slowLoadingMs = 250;

// the day: date, the arc of the goal, eaten and goal tiles, macro bars and the entries (MainPage.Diary.cs)
export function DiaryScreen({
  date,
  onDateChange,
  onAddFood,
}: {
  date: string;
  onDateChange: (date: string) => void;
  onAddFood: () => void;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  // the date pill changes immediately; entries and goals must belong to that date, not the last one viewed
  const progress = useQuery(dailyProgressQuery(date));
  const day = progress.data;
  const [editing, setEditing] = useState<diaryText.MealEntry | null>(null);
  // keep both the date and the effective (possibly inherited) goal that this editor opened with
  const [editingGoal, setEditingGoal] = useState<{ date: string; goal: Nutrition | null } | null>(null);
  const entriesRegion = useRef<HTMLDivElement>(null);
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
  const theme = palette.find(document.documentElement.dataset["theme"]);
  const now = today();

  return (
    <>
      <div className={`nf-date-pill${theme.dateBackground === theme.surface ? " nf-date-pill--outlined" : ""}`}>
        <IconButton
          icon="previous"
          description="Предыдущий день"
          className="nf-date-pill__step"
          testId="diary-previous-day"
          onClick={() => {
            onDateChange(addDays(date, -1));
          }}
        />
        <div className="nf-date-pill__current">
          <span aria-hidden="true">{diaryText.dateLabel(date, now)}</span>
          <input
            type="date"
            className="nf-date-pill__input"
            data-testid="diary-date"
            aria-label={`Выбрать дату, сейчас ${diaryText.dateLabel(date, now)}`}
            value={date}
            onChange={event => {
              const picked = parseIsoDate(event.target.value);
              if (picked !== null && event.target.value !== date) onDateChange(event.target.value);
            }}
          />
        </div>
        <IconButton
          icon="next"
          description="Следующий день"
          className="nf-date-pill__step"
          testId="diary-next-day"
          onClick={() => {
            onDateChange(addDays(date, 1));
          }}
        />
      </div>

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
                  void progress.refetch();
                }}
              />
            }
          />
        </div>
      ) : day !== undefined ? (
        <>
          <DiarySummary
            consumed={day.consumed}
            goal={day.goal}
            onEditGoal={() => {
              setEditingGoal({ date, goal: day.goal });
            }}
          />
          <div className="nf-diary-entries" role="region" aria-label="Записи" tabIndex={-1} data-testid="diary-entries-region" ref={entriesRegion}>
            {day.entries.length === 0 ? (
              <EmptyState
                icon="diary"
                title="Пока пусто"
                message="Опишите, что съели, — текстом, голосом или выбрав продукт из каталога."
                testId="diary-empty"
                action={<ActionButton text="Записать еду" testId="diary-empty-add" onClick={onAddFood} />}
              />
            ) : (
              <>
                <SectionHeader title="Записи" detail={diaryText.entriesSummary(day.entries)} detailTestId="diary-entries-summary" />
                <RowList testId="diary-entries">
                  {day.entries.map(entry => (
                    <Row
                      key={entry.id}
                      title={entry.name}
                      trailing={diaryText.entryCalories(entry)}
                      trailingCaption={`${nutritionText.amount(entry.weightInGrams)} г`}
                      description={diaryText.entryDescription(entry)}
                      hint="Изменить вес или удалить запись"
                      testId="diary-entry"
                      subtitleContent={
                        <MacroLine protein={entry.nutrition.proteinGrams} fat={entry.nutrition.fatGrams} carbs={entry.nutrition.carbohydratesGrams} />
                      }
                      onClick={() => entryActions(entry)}
                    />
                  ))}
                </RowList>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="nf-loading" role="status" data-testid="diary-loading">
          {slow && <Spinner />}
          <Caption>Загружаю дневник…</Caption>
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
