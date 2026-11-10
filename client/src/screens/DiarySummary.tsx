import { AppIcon } from "../components/AppIcon";
import { Pressable } from "../components/Buttons";
import { cx, toneClass, type Tone } from "../components/cx";
import { ProgressBar } from "../components/Containers";
import { NutritionArc, type Nutrition } from "../components/Nutrition";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";

// the arc with what is left in its centre, eaten and goal tiles, then the macro bars (DiarySummary in MainPage.Diary.cs)
export function DiarySummary({
  consumed,
  goal,
  onEditGoal,
}: {
  consumed: Nutrition;
  goal: Nutrition | null;
  onEditGoal: () => void;
}) {
  const target = diaryText.effectiveGoal(goal);
  const headline = diaryText.headline(consumed, goal);

  return (
    <section className="nf-panel nf-diary-summary" aria-label="Итоги дня" data-testid="diary-summary">
      <div className="nf-diary-hero">
        <NutritionArc consumed={consumed} goal={target} />
        <div className="nf-diary-hero__center">
          <p
            className={cx("nf-diary-hero__value", headline.exceeded && "nf-diary-hero__value--exceeded")}
            data-testid={target === null ? "diary-calories" : "diary-headline"}
          >
            <span aria-hidden="true">{headline.value}</span>
            <span className="nf-visually-hidden">{headline.spoken}</span>
          </p>
          <p className="nf-caption nf-diary-hero__caption" aria-hidden="true">
            {headline.caption}
          </p>
        </div>
      </div>

      <div className="nf-diary-stats">
        {target !== null && (
          <div className="nf-stat" data-testid="diary-calories">
            <span className="nf-overline" aria-hidden="true">
              Съедено
            </span>
            <span className="nf-stat__amount" aria-hidden="true">
              <span className="nf-stat__value">{nutritionText.kilocalories(consumed.calories)}</span>
              <span className="nf-caption">ккал</span>
            </span>
            <span className="nf-visually-hidden">{`Съедено ${nutritionText.amount(consumed.calories)} килокалорий`}</span>
          </div>
        )}
        {/* one button in both states: after the first goal is saved the focus comes back to the same element.
            without a goal the centre of the arc already shows what was eaten, the goal prompt takes the whole row */}
        <Pressable
          className={cx("nf-stat nf-stat--action", target === null && "nf-stat--wide")}
          testId="diary-goal"
          onClick={onEditGoal}
          hint="Калории и доли белков, жиров и углеводов"
          description={target === null ? "Сколько осталось? Задать цель" : `Цель ${nutritionText.amount(target.calories)} килокалорий. Изменить цель`}
        >
          <span className="nf-stat__text">
            {target === null ? (
              <>
                <span className="nf-overline">Сколько осталось?</span>
                <span className="nf-stat__value nf-stat__value--prompt">Задать цель</span>
              </>
            ) : (
              <>
                <span className="nf-overline">Цель</span>
                <span className="nf-stat__amount">
                  <span className="nf-stat__value">{nutritionText.kilocalories(target.calories)}</span>
                  <span className="nf-caption">ккал</span>
                </span>
              </>
            )}
          </span>
          <AppIcon kind={target === null ? "target" : "edit"} size={18} className="nf-stat__icon" />
        </Pressable>
      </div>

      <hr className="nf-divider" />

      <div className="nf-diary-macros">
        <MacroProgress name="Белки" consumed={consumed.proteinGrams} goal={target?.proteinGrams} tone="protein" id="protein" />
        <MacroProgress name="Жиры" consumed={consumed.fatGrams} goal={target?.fatGrams} tone="fat" id="fat" />
        <MacroProgress name="Углеводы" consumed={consumed.carbohydratesGrams} goal={target?.carbohydratesGrams} tone="carbs" id="carbs" />
      </div>
    </section>
  );
}

function MacroProgress({
  name,
  consumed,
  goal,
  tone,
  id,
}: {
  name: string;
  consumed: number;
  goal: number | undefined;
  tone: Tone;
  id: string;
}) {
  const text = diaryText.macro(name, consumed, goal);
  return (
    <div className="nf-macro-progress" data-testid={`diary-${id}`}>
      <div className="nf-macro-progress__caption">
        <span className={cx("nf-dot", toneClass(tone))} aria-hidden="true" />
        <span className="nf-text" aria-hidden="true">
          {name}
        </span>
        <span className="nf-macro-progress__amount" aria-hidden="true">
          <span className="nf-macro-progress__eaten">{text.amount}</span>
          <span className="nf-macro-progress__goal">{text.goal}</span>
          {text.excess !== null && <span className="nf-macro-progress__excess">{text.excess}</span>}
        </span>
        <span className="nf-visually-hidden">{text.description}</span>
      </div>
      {goal !== undefined && <ProgressBar value={consumed} maximum={goal} tone={tone} />}
    </div>
  );
}
