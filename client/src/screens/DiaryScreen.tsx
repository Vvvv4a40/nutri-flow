import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { deleteEntry, refreshDiary } from "../api/diary";
import { ApiException } from "../api/errors";
import { dailyProgressQuery } from "../api/queries";
import { ActionButton, IconButton } from "../components/Buttons";
import { EmptyState, Row, RowList } from "../components/Containers";
import { MacroLine } from "../components/Nutrition";
import { Caption, SectionHeader, Spinner } from "../components/Text";
import { addDays, parseIsoDate, today } from "../lib/dates";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";
import * as palette from "../theme/palette";
import { useRunner } from "../ui/uiContext";
import { DiarySummary } from "./DiarySummary";
import { EntryForm } from "./EntryForm";
import { GoalForm } from "./GoalForm";

// how long a day may load before the diary shows the spinner instead of the day it had before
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
  // a day without its own goal shows the last one set before it, and the goal form starts from it.
  // the day left behind stays on screen while the next one loads; only a slow load replaces it with the spinner
  const progress = useQuery({ ...dailyProgressQuery(date), placeholderData: keepPreviousData });
  const [editing, setEditing] = useState<diaryText.MealEntry | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const entriesRegion = useRef<HTMLDivElement>(null);
  const focusEntries = useRef(false);

  const loading = progress.isPending || progress.isPlaceholderData || (progress.isError && progress.isFetching);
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

  const showsDay = progress.data !== undefined && !(progress.isPlaceholderData && slow);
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
            title="Не удалось открыть данные профиля"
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
      ) : showsDay ? (
        <>
          <DiarySummary
            consumed={progress.data.consumed}
            goal={progress.data.goal}
            onEditGoal={() => {
              setEditingGoal(true);
            }}
          />
          <div className="nf-diary-entries" role="region" aria-label="Записи" tabIndex={-1} data-testid="diary-entries-region" ref={entriesRegion}>
            {progress.data.entries.length === 0 ? (
              <EmptyState
                icon="diary"
                title="Пока пусто"
                message="Опишите, что съели, — текстом, голосом или выбрав продукт из каталога."
                testId="diary-empty"
                action={<ActionButton text="Записать еду" testId="diary-empty-add" onClick={onAddFood} />}
              />
            ) : (
              <>
                <SectionHeader title="Записи" detail={diaryText.entriesSummary(progress.data.entries)} detailTestId="diary-entries-summary" />
                <RowList testId="diary-entries">
                  {progress.data.entries.map(entry => (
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
        slow && (
          <div className="nf-loading" role="status" data-testid="diary-loading">
            <Spinner />
            <Caption>Загружаю дневник…</Caption>
          </div>
        )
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

      {editingGoal && (
        <GoalForm
          date={date}
          goal={progress.data?.goal ?? null}
          onSaved={refresh}
          onClose={() => {
            setEditingGoal(false);
          }}
        />
      )}
    </>
  );
}

// true once the condition has held for the delay, false at once when it ends
function useDelayed(active: boolean, delay: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => {
      setElapsed(true);
    }, delay);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [active, delay]);
  return active && elapsed;
}
