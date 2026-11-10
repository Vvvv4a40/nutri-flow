import { useRef, useState } from "react";
import { ActionButton } from "../components/Buttons";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { Headline } from "../components/Text";
import { CalculationChanged, type CaptureState } from "../lib/captureState";
import * as captureText from "../lib/captureText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

// a new weight for one line of the calculation, calculated at once without asking the model again
export function ReviewWeightForm({
  capture,
  line,
  onClose,
}: {
  capture: CaptureState;
  line: captureText.ReviewLine;
  onClose: () => void;
}) {
  const runner = useRunner();
  const [weight, setWeight] = useState(() => (line.grams === null ? "" : nutritionText.amount(line.grams)));
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const save = async () => {
    const grams = nutritionText.tryParseNumber(weight, true);
    if (grams === null) {
      setError(captureText.weightError);
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      try {
        await capture.setDishWeight(line.dishIndex, grams);
      } catch (failure) {
        // the line this form was opened for may be another one now: the calculation on screen is current already
        if (failure instanceof CalculationChanged) onClose();
        throw failure;
      }
      onClose();
    });
  };

  return (
    <FormPage
      title="Сколько съели"
      testId="review-weight-form"
      onClose={onClose}
      footer={<ActionButton text="Сохранить" testId="review-weight-save" onClick={save} />}
    >
      <Headline>{line.name}</Headline>
      <Field
        ref={field}
        label="Вес, г"
        number
        enterKeyHint="done"
        error={error}
        testId="review-weight"
        value={weight}
        onChange={value => {
          setWeight(value);
          setError(null);
        }}
        onEnter={save}
      />
    </FormPage>
  );
}
