import { useRef, useState } from "react";
import { createManualMeal, type Product } from "../api/catalog";
import { useIdempotentAction } from "../api/idempotency";
import { ActionButton } from "../components/Buttons";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { NutritionBlock } from "../components/Nutrition";
import { Headline } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as catalogText from "../lib/catalogText";
import { today } from "../lib/dates";
import * as nutritionText from "../lib/nutritionText";
import { portionNutrition } from "../lib/portion";
import { useRunner } from "../ui/uiContext";
import { ProductCard } from "./ProductParts";

// a portion of a catalog product. the portion is previewed here without a request; the calculation the server makes
// from the product id opens in the food input for the confirmation, as every other way to the diary
export function ProductPortionForm({
  capture,
  product,
  date,
  onStarted,
  onClose,
}: {
  capture: CaptureState;
  product: Product;
  // the day shown in the diary
  date: string;
  // the calculation is ready: the host opens the food input with it
  onStarted: () => void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const action = useIdempotentAction();
  const [grams, setGrams] = useState("");
  const [estimated, setEstimated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const weight = nutritionText.tryParseNumber(grams, true);

  const preview = async () => {
    if (weight === null) {
      setError("Введите вес порции в граммах больше нуля, например 150.");
      field.current?.focus();
      return;
    }

    const quality = estimated ? "Estimated" : "Exact";
    await runner.run(async () => {
      const started = await capture.start(
        () =>
          action.run({ product: product.id, weight, date, quality }, key => createManualMeal(product, weight, date, quality, key)),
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
      title="Порция продукта"
      testId="product-portion"
      onClose={onClose}
      footer={<ActionButton text="Посмотреть расчёт" testId="portion-preview" onClick={preview} />}
    >
      <Headline>{product.name}</Headline>
      <ProductCard product={product} reportable testId="product-portion-card" />
      <Field
        ref={field}
        label="Вес порции, г"
        number
        enterKeyHint="done"
        error={error}
        hint={catalogText.mealDay(date, today())}
        testId="portion-weight"
        value={grams}
        onChange={value => {
          setGrams(value);
          setError(null);
        }}
        onEnter={preview}
      />
      <SwitchRow text="Вес указан примерно" testId="portion-estimated" checked={estimated} onChange={setEstimated} />
      {weight !== null && (
        <NutritionBlock
          caption="Ваша порция"
          value={portionNutrition(product, weight)}
          estimated={estimated || product.dataQuality === "Estimated"}
        />
      )}
    </FormPage>
  );
}
