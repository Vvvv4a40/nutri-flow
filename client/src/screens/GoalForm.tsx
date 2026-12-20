import { useId, useReducer, useRef, useState } from "react";
import { setDailyGoal } from "../api/diary";
import type { components } from "../api/schema";
import { ActionButton, Chip, GhostButton } from "../components/Buttons";
import { cx, toneClass } from "../components/cx";
import { Card } from "../components/Containers";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { Caption, Overline } from "../components/Text";
import { parseIsoDate, today } from "../lib/dates";
import * as diaryText from "../lib/diaryText";
import { GoalEditor, describePreset, presets } from "../lib/goalEditor";
import type { NutritionMacro } from "../lib/macroGoalAllocation";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

type Nutrition = components["schemas"]["NutritionResponse"];

const fullDate = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long", year: "numeric" });
// The diary API keeps the zero goal for this date so the previous goal doesn't carry through it.
const clearedGoal: Nutrition = { calories: 0, proteinGrams: 0, fatGrams: 0, carbohydratesGrams: 0 };

// calories and linked macro shares of the goal of a day; the goal carries over to the days after it
export function GoalForm({
  date,
  goal,
  onSaved,
  onClose,
}: {
  date: string;
  goal: Nutrition | null;
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const runner = useRunner();
  const noteId = useId();
  const activeGoal = diaryText.effectiveGoal(goal);
  const [editor] = useState(() => new GoalEditor(activeGoal));
  // the editor is a plain object, as GoalEditor is in the blazor client, so a change redraws the form by hand
  const [, redraw] = useReducer((version: number) => version + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const calories = useRef<HTMLInputElement>(null);

  const writeGoal = async (target: Nutrition) => {
    await setDailyGoal(date, target);
    await onSaved();
    onClose();
  };

  const save = async () => {
    const next = editor.toGoal();
    if (next === null) {
      setError(diaryText.caloriesError);
      calories.current?.focus();
      return;
    }

    await runner.run(() => writeGoal(next));
  };

  const clear = () =>
    runner.run(async () => {
      const day = parseIsoDate(date);
      const from = day === null ? "выбранного дня" : fullDate.format(day);
      const confirmed = await runner.confirm(
        "Отключить цель?",
        `Цель по калориям и БЖУ отключится с ${from} до следующей сохранённой цели. Записи и предыдущие дни не изменятся.`,
        "Отключить",
        "Оставить цель",
      );
      if (!confirmed) return;

      await writeGoal(clearedGoal);
      runner.announce("Цель отключена.");
    });

  const slider = (macro: NutritionMacro, name: string) => {
    const percent = editor.percent(macro);
    const grams = editor.grams(macro);
    const percentText = nutritionText.macroAmount(percent);
    const id = macro;
    const inputId = `goal-${id}-${noteId}`;
    return (
      <div className="nf-goal-macro">
        <div className="nf-goal-macro__caption">
          <span className={cx("nf-dot", toneClass(macro))} aria-hidden="true" />
          <label className="nf-text nf-text--strong" htmlFor={inputId}>
            {name}
          </label>
          <span className="nf-goal-macro__value" data-testid={`goal-${id}-value`} aria-hidden="true">
            <span className="nf-goal-macro__grams">{grams === null ? "—" : `${nutritionText.macroAmount(grams)} г`}</span>
            <span className="nf-goal-macro__percent">{`${percentText}%`}</span>
          </span>
        </div>
        <input
          type="range"
          id={inputId}
          className={cx("nf-slider", toneClass(macro))}
          min={0}
          max={100}
          step={1}
          value={percent}
          data-testid={`goal-${id}`}
          aria-valuetext={grams === null ? `${percentText} процентов` : `${percentText} процентов, ${nutritionText.macroAmount(grams)} граммов`}
          aria-describedby={noteId}
          onChange={event => {
            editor.setShare(macro, event.target.valueAsNumber);
            redraw();
          }}
        />
      </div>
    );
  };

  return (
    <FormPage
      title="Цель на день"
      testId="goal-form"
      onClose={onClose}
      footer={<ActionButton text="Сохранить цель" testId="goal-save" onClick={save} />}
    >
      <Caption testId="goal-scope">{diaryText.goalScope(date, today())}</Caption>
      <Card className="nf-goal-calories">
        <Overline>Калории</Overline>
        <Field
          ref={calories}
          number
          className="nf-field--hero"
          accessibleLabel="Калории в день"
          enterKeyHint="done"
          hint="ккал в день"
          error={error}
          testId="goal-calories"
          value={editor.caloriesText}
          onChange={value => {
            editor.setCalories(value);
            setError(null);
            redraw();
          }}
          onEnter={save}
        />
      </Card>

      <Overline>Баланс БЖУ</Overline>
      <div className="nf-chips" role="group" aria-label="Готовые наборы">
        {presets.map(preset => (
          <Chip
            key={preset.name}
            text={preset.name}
            selected={preset === editor.preset}
            description={describePreset(preset)}
            onClick={() => {
              editor.applyPreset(preset);
              redraw();
            }}
          />
        ))}
      </div>
      <Card label="Доли калорий">
        {slider("protein", "Белки")}
        {slider("fat", "Жиры")}
        {slider("carbs", "Углеводы")}
        <Caption className="nf-goal-macros__note">
          <span id={noteId}>Доли калорий связаны: когда меняете одну, две другие подстраиваются.</span>
        </Caption>
      </Card>
      {activeGoal !== null && <GhostButton text="Отключить цель" onClick={clear} />}
    </FormPage>
  );
}
