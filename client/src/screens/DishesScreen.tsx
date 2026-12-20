import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { capabilitiesQuery } from "../api/queries";
import { findSavedDish, savedDishesQuery, type SavedDishDetail } from "../api/catalog";
import { ApiException } from "../api/errors";
import { ActionButton, Pressable } from "../components/Buttons";
import { EmptyState, IconTile, Row, RowList } from "../components/Containers";
import { MacroLine } from "../components/Nutrition";
import { Caption, SectionHeader, Spinner } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as catalogText from "../lib/catalogText";
import * as diaryText from "../lib/diaryText";
import { useDelayed } from "../ui/useDelayed";
import { useRunner } from "../ui/uiContext";
import { DishBuilderForm } from "./DishBuilderForm";
import { DishPortionForm } from "./DishPortionForm";

// saved dishes: build one from products or describe it, a portion of a saved one
export function DishesScreen({
  capture,
  date,
  onStarted,
  onOpenInput,
}: {
  capture: CaptureState;
  // the day shown in the diary; a portion goes there
  date: string;
  // a calculation is ready: the host opens the food input with it
  onStarted: () => void;
  onOpenInput: () => void;
}) {
  const runner = useRunner();
  // every opening asks again, as before: a dish may have been saved on another device
  const dishes = useQuery({ ...savedDishesQuery, refetchOnMount: "always" });
  const capabilities = useQuery(capabilitiesQuery);
  const slow = useDelayed(dishes.data === undefined && !dishes.isError, 250);
  const [open, setOpen] = useState<SavedDishDetail | null>(null);
  const [building, setBuilding] = useState(false);

  // the composition is read once the dish is chosen
  const openDish = (id: string) =>
    runner.run(async () => {
      try {
        setOpen(await findSavedDish(id));
      } catch (error) {
        if (!(error instanceof ApiException && error.status === 404)) throw error;
        void dishes.refetch();
        throw new Error("Блюдо не найдено. Откройте раздел «Блюда» заново.", { cause: error });
      }
    });

  // a described dish is the food input in the dish mode; an unfinished record comes first
  const describe = () =>
    runner.run(async () => {
      await capture.ensureLoaded();
      if (capture.blocked || capture.session !== null || capture.text.trim() !== "") {
        await runner.alert("Сначала завершите текущую запись", "Открою её: подтвердите или начните заново, затем опишите блюдо.", "Понятно");
      } else {
        capture.setPurpose("CreateDish");
      }
      onOpenInput();
    });

  return (
    <>
      <SectionHeader title="Добавить блюдо" />
      <div className="nf-methods-frame">
        <div className="nf-methods">
          <Pressable
            className="nf-method"
            description="Собрать блюдо"
            hint="Из продуктов каталога и готового веса"
            testId="dish-create-manual"
            onClick={() => {
              setBuilding(true);
            }}
          >
            <IconTile icon="dishes" />
            <span className="nf-method__title">Собрать блюдо</span>
          </Pressable>
          {capabilities.data?.supportsFreeText === true && (
            <Pressable
              className="nf-method"
              description="Описать словами"
              hint="Ингредиенты и готовый вес текстом или голосом"
              testId="dish-create-text"
              onClick={describe}
            >
              <IconTile icon="sparkle" />
              <span className="nf-method__title">Описать словами</span>
            </Pressable>
          )}
        </div>
      </div>

      {dishes.isError && !dishes.isFetching ? (
        <div role="alert">
          <EmptyState
            icon="warning"
            title="Не удалось загрузить блюда"
            message={diaryText.loadFailed}
            testId="dish-error"
            action={<ActionButton text="Повторить" testId="dish-retry" onClick={() => dishes.refetch()} />}
          />
        </div>
      ) : dishes.data === undefined ? (
        slow && (
          <div className="nf-loading" role="status" data-testid="dish-loading">
            <Spinner />
            <Caption>Загружаю блюда…</Caption>
          </div>
        )
      ) : dishes.data.length === 0 ? (
        <EmptyState
          icon="dishes"
          title="Нет блюд"
          message="Сохраните блюдо, которое готовите часто: состав и готовый вес посчитаются один раз, а порции добавляются в пару касаний."
          testId="dish-catalog-empty"
        />
      ) : (
        <>
          <SectionHeader title="Мои блюда" detail={catalogText.dishes(dishes.data.length)} detailTestId="dish-results-count" />
          <RowList testId="dish-results">
            {dishes.data.map(dish => (
              <Row
                key={dish.id}
                title={dish.name}
                trailing={catalogText.per100Calories(dish.nutritionPer100Grams.calories, dish.nutritionQuality)}
                trailingCaption="ккал / 100 г"
                description={catalogText.dishDescription(dish)}
                hint="Состав и порция"
                testId="saved-dish"
                onClick={() => openDish(dish.id)}
                subtitleContent={
                  <MacroLine
                    protein={dish.nutritionPer100Grams.proteinGrams}
                    fat={dish.nutritionPer100Grams.fatGrams}
                    carbs={dish.nutritionPer100Grams.carbohydratesGrams}
                  />
                }
              />
            ))}
          </RowList>
        </>
      )}

      {open !== null && (
        <DishPortionForm
          capture={capture}
          detail={open}
          date={date}
          onStarted={onStarted}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}

      {building && (
        <DishBuilderForm
          capture={capture}
          date={date}
          onStarted={onStarted}
          onClose={() => {
            setBuilding(false);
          }}
        />
      )}
    </>
  );
}
