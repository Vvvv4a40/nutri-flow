import { useId, useRef, useState } from "react";
import { createManualDish, type ManualIngredient, type Product } from "../api/catalog";
import { useIdempotentAction } from "../api/idempotency";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card, Notice, QualityBadge, RowList } from "../components/Containers";
import { Field, SwitchRow } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { BodyText, Caption, Overline } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as catalogText from "../lib/catalogText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";
import { useFocusLater } from "../ui/useFocusLater";
import { ProductForm } from "./ProductForm";
import { ProductRow } from "./ProductParts";
import { useProductSearch } from "./useProductSearch";

const shownResults = 6;

type ErrorKey = "name" | "ingredient" | "weight" | "removed" | "final";

// a dish from catalog products and its final weight. the ingredient is found by the same live search as the catalog
// instead of a list of every product, and a missing one is added on the spot
export function DishBuilderForm({
  capture,
  date,
  onStarted,
  onClose,
}: {
  capture: CaptureState;
  // the dish is created on the day shown in the diary; only its portions go to the diary
  date: string;
  onStarted: () => void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const action = useIdempotentAction();
  const search = useProductSearch();
  const focusLater = useFocusLater();
  const compositionTitle = useId();
  const [name, setName] = useState("");
  const [ingredients, setIngredients] = useState<readonly (ManualIngredient & { row: number })[]>([]);
  const [selected, setSelected] = useState<Product | null>(null);
  const [weight, setWeight] = useState("");
  const [removed, setRemoved] = useState("");
  const [ingredientEstimated, setIngredientEstimated] = useState(false);
  const [final, setFinal] = useState("");
  const [finalEstimated, setFinalEstimated] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<ErrorKey, string>>>({});
  const [newProduct, setNewProduct] = useState<string | null>(null);
  const nextRow = useRef(0);
  const nameField = useRef<HTMLInputElement>(null);
  const searchField = useRef<HTMLInputElement>(null);
  const weightField = useRef<HTMLInputElement>(null);
  const removedField = useRef<HTMLInputElement>(null);
  const finalField = useRef<HTMLInputElement>(null);
  const composition = useRef<HTMLDivElement>(null);
  const products = search.results;
  const catalogEmpty = products?.length === 0 && search.resultsQuery === "";

  const clearError = (...keys: ErrorKey[]) => {
    setErrors(current => {
      if (keys.every(key => current[key] === undefined)) return current;
      const next = { ...current };
      for (const key of keys) next[key] = undefined;
      return next;
    });
  };

  // back, escape or the back control would drop the whole composition without a word
  const canLeave = () =>
    ingredients.length === 0 && selected === null && name.trim() === "" && final.trim() === ""
      ? Promise.resolve(true)
      : runner.confirm("Выйти без сохранения блюда?", "Название, состав и веса не сохранятся.", "Выйти", "Остаться", true);

  // the same product may go in twice, but on purpose
  const optionHint = (product: Product) => {
    const grams = ingredients.filter(item => item.product.id === product.id).reduce((sum, item) => sum + item.weightInGrams, 0);
    return grams > 0 ? `Уже в составе, ${nutritionText.amount(grams)} г. Добавить ещё раз` : "Выбрать ингредиент";
  };

  const clearIngredient = () => {
    setWeight("");
    setRemoved("");
    setIngredientEstimated(false);
    clearError("weight", "removed");
  };

  const select = (product: Product) => {
    setSelected(product);
    clearError("ingredient");
    focusLater(() => weightField.current);
  };

  const change = () => {
    setSelected(null);
    clearIngredient();
    focusLater(() => searchField.current);
  };

  // the weights of the chosen ingredient; errors for the fields that are wrong, or the ingredient ready to go in
  const readIngredient = (): { ingredient: ManualIngredient | null; found: Partial<Record<ErrorKey, string>> } => {
    const found: Partial<Record<ErrorKey, string>> = {};
    const grams = nutritionText.tryParseNumber(weight, true);
    if (grams === null) found.weight = "Введите вес до готовки в граммах, например 200.";
    let left = 0;
    if (removed.trim() !== "") {
      const value = nutritionText.tryParseNumber(removed);
      if (value === null) found.removed = "Введите, сколько граммов не вошло, или оставьте поле пустым.";
      else left = value;
    }
    if (grams !== null && found.removed === undefined && left > grams) {
      found.removed = "Не вошло больше, чем весил ингредиент. Проверьте оба веса.";
    }
    if (selected === null || grams === null || found.removed !== undefined) return { ingredient: null, found };
    return {
      ingredient: { product: selected, weightInGrams: grams, removedWeightInGrams: left, quality: ingredientEstimated ? "Estimated" : "Exact" },
      found,
    };
  };

  const addRow = (ingredient: ManualIngredient) => {
    const row = nextRow.current++;
    const next = [...ingredients, { ...ingredient, row }];
    setIngredients(next);
    setSelected(null);
    clearIngredient();
    search.setQuery("");
    return next;
  };

  const addIngredient = () => {
    const { ingredient, found } = readIngredient();
    setErrors(current => ({ ...current, weight: found.weight, removed: found.removed }));
    if (ingredient === null) {
      (found.weight !== undefined ? weightField : removedField).current?.focus();
      return;
    }

    const count = addRow(ingredient).length;
    focusLater(
      () => searchField.current,
      () => {
        runner.announce(`«${ingredient.product.name}» в составе, ингредиентов: ${String(count)}`);
      },
    );
  };

  const remove = (row: number) => {
    const gone = ingredients.find(item => item.row === row);
    setIngredients(ingredients.filter(item => item.row !== row));
    // the button that had the focus is gone with its row
    focusLater(
      () => composition.current,
      () => {
        if (gone !== undefined) runner.announce(`«${gone.product.name}» убран из состава`);
      },
    );
  };

  // the product the server stored, with its id, becomes the chosen ingredient
  const onProductSaved = (product: Product) => {
    setSelected(product);
    clearError("ingredient");
    search.setQuery("");
    focusLater(() => weightField.current);
  };

  const preview = async () => {
    const found: Partial<Record<ErrorKey, string>> = {};
    const dishName = name.trim();
    if (dishName === "") found.name = "Введите название блюда, например «Плов».";

    // a chosen product with its weight goes in as if «Добавить в состав» was pressed; a wrong weight keeps its error
    let composed: readonly ManualIngredient[] = ingredients;
    if (selected !== null) {
      const read = readIngredient();
      if (read.found.weight !== undefined) found.weight = read.found.weight;
      if (read.found.removed !== undefined) found.removed = read.found.removed;
      if (read.ingredient !== null) composed = addRow(read.ingredient);
    } else if (ingredients.length === 0) {
      found.ingredient = "Добавьте в состав хотя бы один продукт.";
    }

    const finalWeight = nutritionText.tryParseNumber(final, true);
    if (finalWeight === null) found.final = "Введите вес готового блюда в граммах, например 1180.";

    setErrors(found);
    if (Object.keys(found).length > 0) {
      const first =
        found.name !== undefined
          ? nameField
          : found.weight !== undefined
            ? weightField
            : found.removed !== undefined
              ? removedField
              : found.ingredient !== undefined
                ? searchField
                : finalField;
      focusLater(() => first.current);
      return;
    }

    const quality = finalEstimated ? "Estimated" : "Exact";
    const body = composed.map(({ product, weightInGrams, removedWeightInGrams, quality: weightQuality }) => ({
      product: product.id,
      weightInGrams,
      removedWeightInGrams,
      weightQuality,
    }));
    await runner.run(async () => {
      const started = await capture.start(
        () =>
          action.run({ dishName, body, finalWeight, date, quality }, key =>
            createManualDish(dishName, composed, finalWeight ?? 0, date, quality, key),
          ),
        catalogText.confirmReplace(runner),
      );
      if (started) {
        onClose();
        onStarted();
      }
    });
  };

  return (
    <>
      <FormPage
        title="Блюдо из продуктов"
        testId="dish-builder"
        canLeave={canLeave}
        onClose={onClose}
        footer={<ActionButton text="Посмотреть расчёт блюда" testId="dish-preview" onClick={preview} />}
      >
        <BodyText muted>
          Добавьте ингредиенты из каталога с весом до приготовления, затем укажите вес готового блюда — КБЖУ на 100 г посчитаются по нему.
        </BodyText>
        <Field
          ref={nameField}
          label="Название блюда"
          placeholder="Например, Плов"
          maxLength={200}
          error={errors.name}
          testId="dish-name"
          value={name}
          onChange={value => {
            setName(value);
            clearError("name");
          }}
        />

        <Card className="nf-dish-ingredient" testId="dish-ingredient">
          <Overline>Ингредиент</Overline>
          {selected === null ? (
            <>
              <Field
                ref={searchField}
                label="Продукт из каталога"
                placeholder="Начните вводить название"
                maxLength={200}
                enterKeyHint="search"
                error={errors.ingredient}
                testId="dish-ingredient-search"
                value={search.query}
                onChange={value => {
                  clearError("ingredient");
                  search.setQuery(value);
                }}
                onEnter={search.searchNow}
              />
              <p className="nf-visually-hidden" role="status">
                {catalogText.searchSummary(search)}
              </p>
              {search.failed ? (
                <Notice
                  tone="danger"
                  testId="dish-ingredient-search-error"
                  action={<GhostButton text="Повторить поиск" onClick={search.searchNow} />}
                >
                  Не удалось выполнить поиск. Проверьте подключение к интернету и повторите.
                </Notice>
              ) : products === null ? null : catalogEmpty ? (
                <Notice
                  icon="products"
                  tone="accent"
                  testId="dish-catalog-products-empty"
                  action={
                    <GhostButton
                      text="Добавить продукт"
                      testId="dish-ingredient-new"
                      onClick={() => {
                        setNewProduct("");
                      }}
                    />
                  }
                >
                  В каталоге пока нет продуктов. Добавьте первый ингредиент с упаковки.
                </Notice>
              ) : products.length === 0 ? (
                <div className="nf-dish-ingredient__empty">
                  <Caption>{catalogText.nothingFound(search.resultsQuery)}</Caption>
                  <GhostButton
                    text={`Добавить «${search.resultsQuery}»`}
                    className="nf-issues__action"
                    testId="dish-ingredient-new"
                    onClick={() => {
                      setNewProduct(search.resultsQuery);
                    }}
                  />
                </div>
              ) : (
                <>
                  <RowList testId="dish-ingredient-results">
                    {products.slice(0, shownResults).map(product => (
                      <ProductRow
                        key={String(product.id)}
                        product={product}
                        hint={optionHint(product)}
                        testId="dish-ingredient-option"
                        onClick={() => {
                          select(product);
                        }}
                      />
                    ))}
                  </RowList>
                  {products.length > shownResults && <Caption>Ещё {products.length - shownResults} — уточните название.</Caption>}
                </>
              )}
            </>
          ) : (
            <>
              <div className="nf-dish-ingredient__chosen" data-testid="dish-ingredient-chosen">
                <div className="nf-ingredient__text">
                  <span className="nf-text nf-text--strong">{selected.name}</span>
                  <span className="nf-caption">
                    <span aria-hidden="true">На 100 г: {nutritionText.nutrition(selected)}</span>
                    <span className="nf-visually-hidden">На 100 граммов: {nutritionText.spokenNutrition(selected)}</span>
                  </span>
                </div>
                <GhostButton
                  text="Изменить"
                  description={`Изменить ингредиент «${selected.name}»`}
                  className="nf-dish-ingredient__change"
                  testId="dish-ingredient-change"
                  onClick={change}
                />
              </div>
              <div className="nf-field-grid">
                <Field
                  ref={weightField}
                  label="Вес до готовки, г"
                  number
                  error={errors.weight}
                  testId="dish-ingredient-weight"
                  value={weight}
                  onChange={value => {
                    setWeight(value);
                    clearError("weight");
                  }}
                  onEnter={addIngredient}
                />
                <Field
                  ref={removedField}
                  label="Не вошло, г"
                  number
                  hint="Кости, кожура, слитая вода"
                  error={errors.removed}
                  testId="dish-ingredient-removed"
                  value={removed}
                  onChange={value => {
                    setRemoved(value);
                    clearError("removed");
                  }}
                  onEnter={addIngredient}
                />
              </div>
              <SwitchRow
                text="Вес указан примерно"
                testId="dish-ingredient-estimated"
                checked={ingredientEstimated}
                onChange={setIngredientEstimated}
              />
              <ActionButton text="Добавить в состав" secondary testId="dish-ingredient-add" onClick={addIngredient} />
            </>
          )}
        </Card>

        <div
          ref={composition}
          className="nf-card nf-dish-composition"
          role="region"
          aria-labelledby={compositionTitle}
          tabIndex={-1}
          data-testid="dish-composition"
        >
          <p id={compositionTitle} className="nf-overline">
            {ingredients.length === 0 ? "Состав пока пуст" : `Состав · ${String(ingredients.length)}`}
          </p>
          {ingredients.length === 0 ? (
            <Caption>Выберите продукт выше, укажите его вес и нажмите «Добавить в состав».</Caption>
          ) : (
            <ul className="nf-ingredients" role="list">
              {ingredients.map(ingredient => (
                <li key={ingredient.row} className="nf-ingredient nf-dish-composition__item" data-testid="dish-composition-item">
                  <div className="nf-ingredient__text">
                    <span className="nf-text nf-text--strong">{ingredient.product.name}</span>
                    <span className="nf-caption">{catalogText.ingredientWeight(ingredient.weightInGrams, ingredient.removedWeightInGrams)}</span>
                    {ingredient.quality === "Estimated" && (
                      <span className="nf-badges">
                        <QualityBadge quality="Estimated" />
                      </span>
                    )}
                  </div>
                  <GhostButton
                    text="Убрать"
                    danger
                    description={`Убрать «${ingredient.product.name}» из состава`}
                    className="nf-ingredient__value"
                    testId="dish-ingredient-remove"
                    onClick={() => {
                      remove(ingredient.row);
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>

        <Field
          ref={finalField}
          label="Вес готового блюда, г"
          number
          error={errors.final}
          hint="Взвесьте всё блюдо после готовки: КБЖУ на 100 г посчитаются по этому весу."
          testId="dish-final-weight"
          value={final}
          onChange={value => {
            setFinal(value);
            clearError("final");
          }}
        />
        <SwitchRow text="Готовый вес указан примерно" testId="dish-final-estimated" checked={finalEstimated} onChange={setFinalEstimated} />
      </FormPage>

      {newProduct !== null && (
        <ProductForm
          initialName={newProduct}
          reason={catalogEmpty ? "В каталоге пока нет продуктов. После сохранения продукт сразу станет ингредиентом блюда." : undefined}
          onSaved={onProductSaved}
          onClose={() => {
            setNewProduct(null);
          }}
        />
      )}
    </>
  );
}
