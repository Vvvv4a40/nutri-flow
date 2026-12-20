import type { Ref } from "react";
import type { MealSession } from "../api/meals";
import { AppIcon } from "../components/AppIcon";
import { GhostButton, Pressable } from "../components/Buttons";
import { Badge, Notice } from "../components/Containers";
import { MacroLine } from "../components/Nutrition";
import { Caption } from "../components/Text";
import * as captureText from "../lib/captureText";
import { today } from "../lib/dates";
import * as nutritionText from "../lib/nutritionText";

// a diary meal before it is written down: what was understood and how much it comes to, one line per food.
// everything that can be assumed is assumed and marked «≈»; a line is corrected with one tap.
// ref: the section takes the focus after a new calculation, the sum is the first thing to read
export function MealReview({
  session,
  canEnterNutrition,
  canEstimate,
  enabled = true,
  onLine,
  onEstimate,
  ref,
}: {
  session: MealSession;
  canEnterNutrition: boolean;
  // the server has a recognition service to estimate missing nutrition
  canEstimate: boolean;
  enabled?: boolean;
  onLine: (line: captureText.ReviewLine) => unknown;
  onEstimate: () => unknown;
  ref?: Ref<HTMLElement>;
}) {
  const summary = captureText.review(session);
  return (
    <>
      <section ref={ref} className="nf-panel nf-review" aria-label="Что записываем" tabIndex={-1} data-testid="review">
        <p className="nf-caption" data-testid="review-day">
          В дневник · {captureText.diaryDay(session.mealDate, today())}
        </p>
        <div className="nf-review__total" data-testid="draft-status">
          <p className="nf-review__calories">
            <span aria-hidden="true">
              {summary.estimated ? "≈ " : null}
              {nutritionText.kilocalories(summary.total.calories)}
            </span>
            <span className="nf-review__unit" aria-hidden="true">
              ккал
            </span>
            <span className="nf-visually-hidden">
              {summary.estimated ? "Примерно " : null}
              {nutritionText.amount(summary.total.calories)} килокалорий
            </span>
          </p>
          <MacroLine protein={summary.total.proteinGrams} fat={summary.total.fatGrams} carbs={summary.total.carbohydratesGrams} />
        </div>
        <ul className="nf-review__lines" role="list" data-testid="draft-ingredients">
          {summary.lines.map(line => (
            <li key={line.dishIndex} className="nf-review__line">
              <Pressable
                className="nf-review__row"
                description={captureText.reviewLineDescription(line)}
                hint={captureText.reviewLineHint(canEnterNutrition)}
                testId="review-row"
                enabled={enabled}
                onClick={() => onLine(line)}
              >
                <span className="nf-review__text">
                  <span className="nf-review__name">{line.name}</span>
                  <span className="nf-caption">{line.detail}</span>
                </span>
                {line.nutrition !== null ? (
                  <span className="nf-review__value">
                    {line.estimated ? "≈ " : null}
                    {nutritionText.kilocalories(line.nutrition.calories)} ккал
                  </span>
                ) : (
                  <Badge text={line.missingProduct === null ? "нет веса" : "нет КБЖУ"} tone="warning" />
                )}
                <AppIcon kind="next" size={16} className="nf-review__chevron" />
              </Pressable>
            </li>
          ))}
        </ul>
        {summary.estimated && (
          <Caption testId="review-estimated">Знаком ≈ отмечены приблизительные значения. Нажмите на строку, чтобы их уточнить.</Caption>
        )}
      </section>

      {summary.lacksNutrition && (
        <Notice
          tone="warning"
          testId="review-missing"
          action={canEstimate ? <GhostButton text="Подобрать КБЖУ" testId="review-estimate" enabled={enabled} onClick={onEstimate} /> : undefined}
        >
          {captureText.missingNutrition(canEnterNutrition, canEstimate)}
        </Notice>
      )}

      {session.clarificationQuestions.length > 0 && (
        <Notice icon="warning" tone="accent" testId="draft-questions">
          {session.clarificationQuestions.map(question => (
            <span key={question} className="nf-label-question">
              {question}
            </span>
          ))}
        </Notice>
      )}
    </>
  );
}
