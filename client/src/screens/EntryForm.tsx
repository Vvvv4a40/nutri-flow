import { useRef, useState } from "react";
import { updateEntryWeight } from "../api/diary";
import { ActionButton } from "../components/Buttons";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { NutritionBlock } from "../components/Nutrition";
import { Headline } from "../components/Text";
import * as diaryText from "../lib/diaryText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

// a new weight for a diary entry; nutrition is recalculated by the server from the confirmed snapshot
export function EntryForm({
  entry,
  onSaved,
  onClose,
}: {
  entry: diaryText.MealEntry;
  // runs after the server accepted the change or refused it as outdated, so the diary shows the current entry
  onSaved: () => Promise<void>;
  onClose: () => void;
}) {
  const runner = useRunner();
  const [weight, setWeight] = useState(() => nutritionText.amount(entry.weightInGrams));
  const [estimated, setEstimated] = useState(false);
  const [qualityChanged, setQualityChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const save = async () => {
    const parsed = nutritionText.tryParseNumber(weight, true);
    if (parsed === null) {
      setError(diaryText.weightError);
      field.current?.focus();
      return;
    }

    await runner.run(async () => {
      // an unchanged entry needs no request, and closing the form is all that is left
      if (parsed !== entry.weightInGrams || qualityChanged) {
        try {
          await updateEntryWeight(entry, parsed, estimated);
        } catch (failure) {
          const told = diaryText.entryChangeFailure(failure);
          // a conflict or a vanished entry: the form is stale, so the diary reloads and the form closes behind the dialog
          if (told !== failure) {
            await onSaved();
            onClose();
          }
          throw told;
        }
        await onSaved();
      }

      onClose();
    });
  };

  return (
    <FormPage
      title="Изменить запись"
      testId="entry-form"
      onClose={onClose}
      footer={<ActionButton text="Сохранить" testId="entry-save" onClick={save} />}
    >
      <Headline>{entry.name}</Headline>
      <NutritionBlock caption="Сейчас" value={entry.nutrition} />
      <Field
        ref={field}
        label="Вес порции, г"
        number
        enterKeyHint="done"
        error={error}
        testId="entry-weight"
        hint="КБЖУ пересчитаются по сохранённому составу."
        value={weight}
        onChange={value => {
          setWeight(value);
          setError(null);
        }}
        onEnter={save}
      />
      <SwitchRow
        text="Новый вес указан примерно"
        testId="entry-estimated"
        checked={estimated}
        onChange={checked => {
          setEstimated(checked);
          setQualityChanged(true);
        }}
      />
    </FormPage>
  );
}
