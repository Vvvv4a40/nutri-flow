import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { addProduct, refreshProducts, type Product } from "../api/catalog";
import { ApiException } from "../api/errors";
import { ActionButton } from "../components/Buttons";
import { Notice } from "../components/Containers";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Overline } from "../components/Text";
import * as catalogText from "../lib/catalogText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

type NutrientKey = "calories" | "protein" | "fat" | "carbs";
type ErrorKey = "name" | NutrientKey | "barcode";

const nutrients: readonly { key: NutrientKey; label: string; error: string }[] = [
  { key: "calories", label: "Калории, ккал", error: "Введите калории, например 110." },
  { key: "protein", label: "Белки, г", error: "Введите белки, например 3,6 или 0." },
  { key: "fat", label: "Жиры, г", error: "Введите жиры, например 1,3 или 0." },
  { key: "carbs", label: "Углеводы, г", error: "Введите углеводы, например 21,3 или 0." },
];

const duplicate = "Продукт с таким названием уже есть. Выберите другое название, например добавьте марку.";

// a catalog product typed in from the package (ProductForm of the blazor client). the check of a label photo opens
// this form with the values it read; that comes with the label and barcode section
export function ProductForm({
  initialName = "",
  exactName = false,
  initial = null,
  reason,
  onSaved,
  onClose,
}: {
  initialName?: string;
  // the name is an ingredient of a calculation without nutrition: the calculation looks for exactly this name
  exactName?: boolean;
  // the estimate the user corrects; a product with exact values takes its place in the calculation
  initial?: Product | null;
  // why the form opened instead of the screen the user asked for, for example an empty catalog
  reason?: string | undefined;
  // runs inside the saving action, after the form is closed
  onSaved: (product: Product) => Promise<void> | void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  const [name, setName] = useState(initialName);
  const [values, setValues] = useState<Record<NutrientKey, string>>(() => ({
    calories: initial === null ? "" : nutritionText.amount(initial.calories),
    protein: initial === null ? "" : nutritionText.amount(initial.proteinGrams),
    fat: initial === null ? "" : nutritionText.amount(initial.fatGrams),
    carbs: initial === null ? "" : nutritionText.amount(initial.carbohydratesGrams),
  }));
  const [barcode, setBarcode] = useState("");
  const [estimated, setEstimated] = useState(false);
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
    const order: readonly ErrorKey[] = ["name", "calories", "protein", "fat", "carbs", "barcode"];
    const first = order.find(key => found[key] !== undefined);
    if (first !== undefined) fields.current[first]?.focus();
  };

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
    if (Object.keys(found).length > 0) {
      showErrors(found);
      return;
    }

    const outcome = { exists: false };
    await runner.run(async () => {
      let product: Product;
      try {
        product = await addProduct({
          name: trimmed,
          calories: numbers.calories ?? 0,
          proteinGrams: numbers.protein ?? 0,
          fatGrams: numbers.fat ?? 0,
          carbohydratesGrams: numbers.carbs ?? 0,
          isEstimated: estimated,
          barcode: code === "" ? null : code,
        });
      } catch (error) {
        // the same product is in the catalog already: the field says what to change, not a dialog
        if (error instanceof ApiException && error.code === "product_exists") {
          outcome.exists = true;
          return;
        }
        throw error;
      }

      void refreshProducts(client);
      onClose();
      await onSaved(product);
    });

    if (outcome.exists) showErrors({ name: duplicate });
  };

  return (
    <FormPage
      title="Новый продукт"
      testId="product-form"
      onClose={onClose}
      footer={<ActionButton text="Сохранить продукт" testId="product-save" onClick={save} />}
    >
      {reason !== undefined && (
        <Notice icon="products" tone="accent" testId="product-form-reason">
          {reason}
        </Notice>
      )}
      <BodyText muted>Перенесите значения на 100 г с упаковки или из другого известного источника.</BodyText>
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
      <Overline>Пищевая ценность на 100 г</Overline>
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
      <SwitchRow
        text="Значения приблизительные"
        hint="Например, взяты по похожему продукту"
        testId="product-estimated"
        checked={estimated}
        onChange={setEstimated}
      />
    </FormPage>
  );
}
