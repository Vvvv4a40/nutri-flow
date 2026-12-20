import { AppIcon } from "../components/AppIcon";
import { Pressable } from "../components/Buttons";
import { cx, toneClass } from "../components/cx";
import { NutrientWheel, type Nutrition } from "../components/Nutrition";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";
import * as wheelGeometry from "../lib/wheelGeometry";
import { useTween, type TweenPlan } from "../ui/useTween";
import { useDiarySwipe } from "../ui/useDiarySwipe";

type Nutrient = { name: string; tone: wheelGeometry.NutrientTone; eaten: number; shown: number; goal: number | undefined };

const channels = (value: Nutrition) => [value.calories, value.proteinGrams, value.fatGrams, value.carbohydratesGrams];

// the calorie line and its number take the whole draw; the sections fill one after another within it and end with it.
// on arrival the drawing waits for the wheel to start appearing, a change of the day moves at once
const wheelPlan: TweenPlan = (index, motion, first) => {
  const lead = first ? motion.base : 0;
  if (index === 0) return { delay: lead, duration: motion.draw };
  return { delay: lead + ((index - 1) * (motion.draw - motion.slow)) / 2, duration: motion.slow };
};

// the number keeps its size with large system text, it has to stay inside the centre of the wheel; a long one is smaller
const longValue = 6;

// the wheel of the day with what is left in its centre, then the eaten nutrients against their goals
export function DiarySummary({
  consumed,
  goal,
  canEditGoal = true,
  onEditGoal,
  onSwipe,
}: {
  consumed: Nutrition;
  goal: Nutrition | null;
  canEditGoal?: boolean;
  onEditGoal: () => void;
  onSwipe?: (step: -1 | 1) => void;
}) {
  const swipe = useDiarySwipe(onSwipe);
  const target = diaryText.effectiveGoal(goal);
  const [calories = 0, protein = 0, fat = 0, carbs = 0] = useTween(channels(consumed), wheelPlan);
  const frame = { calories, proteinGrams: protein, fatGrams: fat, carbohydratesGrams: carbs };
  const geometry = wheelGeometry.create(consumed, target, frame);
  const headline = diaryText.headline(consumed, target, calories);
  const final = diaryText.headline(consumed, target);
  const action = diaryText.goalAction(target);
  const nutrients: Nutrient[] = [
    { name: diaryText.nutrientNames.protein, tone: "protein", eaten: consumed.proteinGrams, shown: protein, goal: target?.proteinGrams },
    { name: diaryText.nutrientNames.fat, tone: "fat", eaten: consumed.fatGrams, shown: fat, goal: target?.fatGrams },
    { name: diaryText.nutrientNames.carbs, tone: "carbs", eaten: consumed.carbohydratesGrams, shown: carbs, goal: target?.carbohydratesGrams },
  ];

  return (
    <section className={cx("nf-day", `nf-day--${headline.state}`)} aria-label={diaryText.summaryLabel} data-testid="diary-summary" data-state={headline.state}>
      <div className="nf-day__glow" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>

      <div className="nf-day__stage">
        <div className={cx("nf-day__wheel", onSwipe !== undefined && "nf-day__wheel--swipe")} {...swipe}>
          <NutrientWheel
            geometry={geometry}
            state={headline.state}
            action={
              // one button in both states: after the first goal is saved the focus comes back to the same element
              <Pressable
                className="nf-wheel__hit"
                testId="diary-goal"
                enabled={canEditGoal}
                onClick={onEditGoal}
                hint={diaryText.goalHint}
                description={action.description}
              />
            }
          >
            <p className="nf-wheel__caption" aria-hidden="true">
              {headline.caption}
            </p>
            <p
              className={cx("nf-wheel__value", final.value.length >= longValue && "nf-wheel__value--long")}
              data-testid={target === null ? "diary-calories" : "diary-headline"}
            >
              <span className="nf-wheel__number" aria-hidden="true">
                {headline.value}
              </span>
              <span className="nf-visually-hidden">{headline.spoken}</span>
            </p>
            <p className="nf-wheel__goal" aria-hidden="true">
              <AppIcon kind={target === null ? "target" : "edit"} size={14} className="nf-wheel__goal-icon" />
              <span>{action.text}</span>
            </p>
          </NutrientWheel>
        </div>
      </div>

      <div className="nf-nutrients">
        <ul className="nf-nutrients__list" role="list" aria-label={diaryText.nutrientsLabel}>
          {nutrients.map(nutrient => (
            <NutrientColumn key={nutrient.tone} nutrient={nutrient} />
          ))}
        </ul>
      </div>
    </section>
  );
}

function NutrientColumn({ nutrient }: { nutrient: Nutrient }) {
  const text = diaryText.macro(nutrient.name, nutrient.eaten, nutrient.goal);
  const shown = nutritionText.macroAmount(nutrient.shown);
  const over = nutrient.goal !== undefined && nutritionText.tidy(nutrient.eaten - nutrient.goal) > 0;
  const share = nutrient.goal !== undefined && nutrient.goal > 0 ? Math.min(1, Math.max(0, nutrient.shown / nutrient.goal)) : null;
  return (
    <li className="nf-nutrient" data-testid={`diary-${nutrient.tone}`}>
      <span className="nf-nutrient__name" aria-hidden="true">
        <span className={cx("nf-nutrient__mark", toneClass(nutrient.tone))} />
        {nutrient.name}
      </span>
      <span className={cx("nf-nutrient__value", over && "nf-nutrient__value--over")} aria-hidden="true">
        {shown}{text.goal}
      </span>
      {share !== null && (
        <svg className={cx("nf-nutrient__bar", toneClass(nutrient.tone))} width="100%" height="3" aria-hidden="true" focusable="false">
          <rect className="nf-nutrient__track" width="100%" height="3" rx="1.5" />
          {share > 0 && <rect className="nf-nutrient__fill" width={`${wheelGeometry.svgNumber(share * 100)}%`} height="3" rx="1.5" />}
        </svg>
      )}
      {over && text.excess === null && (
        <span className="nf-nutrient__over-note" aria-hidden="true">{diaryText.smallNutrientExcess}</span>
      )}
      <span className="nf-visually-hidden">{text.description}</span>
    </li>
  );
}
