import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { addProduct, refreshProducts, type Product } from "../api/catalog";
import { addLabelProduct, type LabelDraft } from "../api/media";
import { ActionButton } from "../components/Buttons";
import { Notice } from "../components/Containers";
import { LabelPhoto } from "../components/Photo";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Caption, Overline } from "../components/Text";
import * as catalogText from "../lib/catalogText";
import * as labelText from "../lib/labelText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

type NutrientKey = "calories" | "protein" | "fat" | "carbs";
type ErrorKey = "name" | NutrientKey | "barcode" | "checked";

// what the photo of a label gave, and the photo itself to compare the values with
export type LabelReading = { draft: LabelDraft; photo: Blob };

const nutrients: readonly { key: NutrientKey; label: string; error: string }[] = [
  { key: "calories", label: "Калории, ккал", error: "Введите калории, например 110." },
  { key: "protein", label: "Белки, г", error: "Введите белки, например 3,6 или 0." },
  { key: "fat", label: "Жиры, г", error: "Введите жиры, например 1,3 или 0." },
  { key: "carbs", label: "Углеводы, г", error: "Введите углеводы, например 21,3 или 0." },
];


// a catalog product typed in from the package or checked against a photo of its label (ProductForm of the blazor client)
export function ProductForm({
  initialName = "",
  exactName = false,
  initial = null,
  initialBarcode = "",
  label = null,
  reason,
  onSaved,
  onClose,
}: {
  initialName?: string;
  // the name is an ingredient of a calculation without nutrition: the calculation looks for exactly this name
  exactName?: boolean;
  // the estimate the user corrects; a product with exact values takes its place in the calculation
  initial?: Product | null;
  // the digits a barcode search did not find
  initialBarcode?: string;
  // the values a label photo gave; the product keeps a reference to the photo saved on the server
  label?: LabelReading | null;
  // why the form opened instead of the screen the user asked for, for example an empty catalog
  reason?: string | undefined;
  // runs inside the saving action, after the form is closed
  onSaved: (product: Product) => Promise<void> | void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  const draft = label?.draft ?? null;
  const basis = draft === null ? null : labelText.basisOf(draft);
  const [name, setName] = useState(draft?.productName ?? initialName);
  // a value the label does not show stays empty: nothing is made up for it
  const [values, setValues] = useState<Record<NutrientKey, string>>(() => ({
    calories: amountOf(draft === null ? initial?.calories : draft.calories),
    protein: amountOf(draft === null ? initial?.proteinGrams : draft.proteinGrams),
    fat: amountOf(draft === null ? initial?.fatGrams : draft.fatGrams),
    carbs: amountOf(draft === null ? initial?.carbohydratesGrams : draft.carbohydratesGrams),
  }));
  const [barcode, setBarcode] = useState(initialBarcode);
  const [estimated, setEstimated] = useState(false);
  const [checked, setChecked] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({});
  const fields = useRef<Partial<Record<ErrorKey, HTMLInputElement | null>>>({});

  const clearError = (key: ErrorKey) => {
    setErrors(current => {
      if (current[key] === undefined) return current;
      return { ...current, [key]: undefined };
    });
  };

  // the first wrong field takes the focus; every error stays under its own field
  const showErrors = (found: Partial<Record<ErrorKey, string>>) => {
    setErrors(found);
    const order: readonly ErrorKey[] = ["name", "calories", "protein", "fat", "carbs", "barcode", "checked"];
    const first = order.find(key => found[key] !== undefined);
    if (first !== undefined) fields.current[first]?.focus();
  };

  // a manual form asks before it is left only when something was typed over what it opened with
  const isEdited = () =>
    name !== initialName ||
    barcode !== initialBarcode ||
    estimated ||
    values.calories !== amountOf(initial?.calories) ||
    values.protein !== amountOf(initial?.proteinGrams) ||
    values.fat !== amountOf(initial?.fatGrams) ||
    values.carbs !== amountOf(initial?.carbohydratesGrams);

  const save = async () => {
    const found: Partial<Record<ErrorKey, string>> = {};
    const trimmed = name.trim();
    if (trimmed === "") found.name = "Введите название продукта, например «Гречка отварная».";
    const numbers: Partial<Record<NutrientKey, number>> = {};
    for (const nutrient of nutrients) {
      const value = nutritionText.tryParseNumber(values[nutrient.key]);
      if (value === null) found[nutrient.key] = nutrient.error;
      else numbers[nutrient.key] = value;
    }
    const code = barcode.trim();
    const barcodeProblem = code === "" ? null : catalogText.barcodeProblem(code);
    if (barcodeProblem !== null) found.barcode = barcodeProblem;
    const checkProblem = basis === null ? null : labelText.checkProblem(basis, checked);
    if (checkProblem !== null) found.checked = checkProblem;
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }

    await runner.run(async () => {
      const typed = {
        name: trimmed,
        calories: numbers.calories ?? 0,
        proteinGrams: numbers.protein ?? 0,
        fatGrams: numbers.fat ?? 0,
        carbohydratesGrams: numbers.carbs ?? 0,
        barcode: code === "" ? null : code,
      };
      // the shared catalog merges a product it already has without a word: the user simply finds it in the list
      const product: Product =
        draft === null
          ? await addProduct({ ...typed, isEstimated: estimated })
          : await addLabelProduct({ ...typed, photoReference: draft.photoReference });

      void refreshProducts(client);
      onClose();
      await onSaved(product);
    });
  };

  return (
    <FormPage
      title={draft === null ? "Новый продукт" : "Проверка этикетки"}
      testId="product-form"
      onClose={onClose}
      canLeave={
        draft === null
          ? isEdited()
            ? () => runner.confirm("Выйти без сохранения продукта?", "Введённые значения не сохранятся.", "Выйти", "Остаться", true)
            : undefined
          : () => runner.confirm("Выйти без сохранения продукта?", "Значения с этикетки не сохранятся.", "Выйти", "Остаться", true)
      }
      footer={<ActionButton text="Сохранить продукт" testId="product-save" onClick={save} />}
    >
      {reason !== undefined && (
        <Notice icon="products" tone="accent" testId="product-form-reason">
          {reason}
        </Notice>
      )}
      {label !== null && draft !== null && basis !== null ? (
        <>
          <LabelPhoto photo={label.photo} />
          <Notice tone={basis === "Per100Grams" ? "accent" : "warning"} icon={basis === "Per100Grams" ? "check" : "warning"} testId="label-note">
            {labelText.note(basis)}
            {draft.clarificationQuestions.map(question => (
              <span key={question} className="nf-label-question">
                {question}
              </span>
            ))}
          </Notice>
          {labelText.valuesDisagree(draft) && <Notice testId="label-disagree">{labelText.disagree}</Notice>}
        </>
      ) : (
        <BodyText muted>Перенесите значения на 100 г с упаковки или из другого известного источника.</BodyText>
      )}
      <Field
        ref={element => {
          fields.current.name = element;
        }}
        label="Название"
        placeholder="Например, Творог 5% «Простоквашино»"
        maxLength={200}
        error={errors.name}
        // the calculation matches products by their exact name, another name would leave the ingredient without nutrition
        hint={exactName && initialName !== "" ? `Расчёт найдёт продукт по названию «${initialName}». Другое название в расчёт не подставится.` : undefined}
        testId="product-name"
        value={name}
        onChange={value => {
          setName(value);
          clearError("name");
        }}
      />
      <Overline>{basis === null ? "Пищевая ценность на 100 г" : labelText.valuesTitle(basis)}</Overline>
      <div className="nf-field-grid">
        {nutrients.map(nutrient => (
          <Field
            key={nutrient.key}
            ref={element => {
              fields.current[nutrient.key] = element;
            }}
            label={nutrient.label}
            number
            error={errors[nutrient.key]}
            testId={`product-${nutrient.key}`}
            value={values[nutrient.key]}
            onChange={value => {
              setValues(current => ({ ...current, [nutrient.key]: value }));
              clearError(nutrient.key);
            }}
          />
        ))}
      </div>
      <Field
        ref={element => {
          fields.current.barcode = element;
        }}
        label="Штрихкод"
        placeholder="Необязательно"
        digits
        plain
        maxLength={32}
        error={errors.barcode}
        testId="product-barcode"
        value={barcode}
        onChange={value => {
          setBarcode(value);
          clearError("barcode");
        }}
      />
      {basis === null ? (
        <SwitchRow
          text="Значения приблизительные"
          hint="Например, взяты по похожему продукту"
          testId="product-estimated"
          checked={estimated}
          onChange={setEstimated}
        />
      ) : (
        <SwitchRow
          ref={element => {
            fields.current.checked = element;
          }}
          text={labelText.checkedTitle}
          hint={labelText.checkedHint(basis)}
          error={errors.checked}
          testId="product-checked"
          checked={checked}
          onChange={value => {
            setChecked(value);
            clearError("checked");
          }}
        />
      )}
      <Caption testId="product-shared-note">{catalogText.sharedNotice}</Caption>
    </FormPage>
  );
}

function amountOf(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : nutritionText.amount(value);
}
