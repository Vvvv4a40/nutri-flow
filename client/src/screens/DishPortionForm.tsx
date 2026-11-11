import { useRef, useState } from "react";
import { createSavedDishMeal, type SavedDishDetail } from "../api/catalog";
import { useIdempotentAction } from "../api/idempotency";
import { ActionButton } from "../components/Buttons";
import { Card, Expander, QualityBadge } from "../components/Containers";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { NutritionBlock } from "../components/Nutrition";
import { Caption, Headline } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as captureText from "../lib/captureText";
import * as catalogText from "../lib/catalogText";
import { today } from "../lib/dates";
import * as nutritionText from "../lib/nutritionText";
import { portionNutrition } from "../lib/portion";
import { useRunner } from "../ui/uiContext";

// a portion of a saved dish, previewed here without a request; the calculation opens in the food input for the confirmation
export function DishPortionForm({
  capture,
  detail,
  date,
  onStarted,
  onClose,
}: {
  capture: CaptureState;
  detail: SavedDishDetail;
  // the day shown in the diary
  date: string;
  onStarted: () => void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const action = useIdempotentAction();
  const [grams, setGrams] = useState("");
  const [estimated, setEstimated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [compositionShown, setCompositionShown] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const dish = detail.savedDish;
  const weight = nutritionText.tryParseNumber(grams, true);

  const preview = async () => {
    if (weight === null) {
      setError("Введите вес съеденной порции в граммах больше нуля, например 250.");
      field.current?.focus();
      return;
    }

    const quality = estimated ? "Estimated" : "Exact";
    await runner.run(async () => {
      const started = await capture.start(
        () => action.run({ dish: dish.id, weight, date, quality }, key => createSavedDishMeal(dish, weight, date, quality, key)),
        catalogText.confirmReplace(runner),
      );
      if (started) {
        onClose();
        onStarted();
      }
    });
  };

  return (
    <FormPage
      title="Порция блюда"
      testId="dish-portion"
      onClose={onClose}
      footer={<ActionButton text="Посмотреть расчёт порции" testId="dish-portion-preview" onClick={preview} />}
    >
      <Headline>{dish.name}</Headline>
      <Card testId="dish-portion-card">
        <NutritionBlock caption="На 100 г" value={dish.nutritionPer100Grams} estimated={dish.nutritionQuality === "Estimated"} />
        <div className="nf-badges">
          <QualityBadge quality={dish.nutritionQuality} />
        </div>
        <Caption>{captureText.finalWeight(dish.finalWeightInGrams)}</Caption>
      </Card>
      <Field
        ref={field}
        label="Съеденная порция, г"
        number
        enterKeyHint="done"
        error={error}
        hint={catalogText.mealDay(date, today())}
        testId="dish-portion-weight"
        value={grams}
        onChange={value => {
          setGrams(value);
          setError(null);
        }}
        onEnter={preview}
      />
      <SwitchRow text="Вес указан примерно" testId="dish-portion-estimated" checked={estimated} onChange={setEstimated} />
      {weight !== null && (
        <NutritionBlock
          caption="Ваша порция"
          value={portionNutrition(dish.nutritionPer100Grams, weight)}
          estimated={estimated || dish.nutritionQuality === "Estimated"}
        />
      )}
      <Card>
        <Expander
          title={`Состав · ${String(detail.dish.ingredients.length)}`}
          expanded={compositionShown}
          onExpandedChange={setCompositionShown}
          testId="dish-portion-ingredients-toggle"
        >
          <ul className="nf-ingredients" role="list" data-testid="dish-portion-ingredients">
            {detail.dish.ingredients.map((ingredient, index) => (
              <li key={index} className="nf-ingredient">
                <div className="nf-ingredient__text">
                  <span className="nf-text nf-text--strong">{ingredient.resolvedProduct?.name ?? ingredient.productName}</span>
                  {ingredient.resolvedProduct != null && (
                    <span className="nf-caption">{catalogText.ingredientSource(ingredient.resolvedProduct)}</span>
                  )}
                </div>
                <span className="nf-caption nf-ingredient__value">{catalogText.savedIngredientWeight(ingredient)}</span>
              </li>
            ))}
          </ul>
        </Expander>
      </Card>
    </FormPage>
  );
}
