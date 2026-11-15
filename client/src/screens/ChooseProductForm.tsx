import { useQuery } from "@tanstack/react-query";
import { namesakesQuery, productId, type Product } from "../api/catalog";
import { GhostButton } from "../components/Buttons";
import { EmptyState, Notice, RowList } from "../components/Containers";
import { FormPage } from "../components/FormPage";
import { BodyText, Headline, SectionHeader } from "../components/Text";
import { CalculationChanged, type CaptureState } from "../lib/captureState";
import type { ProductChoice } from "../lib/captureText";
import * as catalogText from "../lib/catalogText";
import { describeError } from "../ui/describeError";
import { useRunner } from "../ui/uiContext";
import { ProductRow } from "./ProductParts";

// another product of the same name for an ingredient of the calculation. the shared catalog may hold several:
// someone's «творог 5%» with other numbers is a product of its own, and the calculation took the first in its order
export function ChooseProductForm({
  capture,
  dishIndex,
  choice,
  onChanged,
  onClose,
}: {
  capture: CaptureState;
  dishIndex: number;
  choice: ProductChoice;
  // the calculation changed elsewhere and was read again; the form closes behind the dialog
  onChanged?: () => void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const namesakes = useQuery(namesakesQuery(choice.productName));
  const currentId = choice.current?.id ?? null;

  const take = (product: Product) =>
    runner.run(async () => {
      if (product.id === currentId) {
        onClose();
        return;
      }
      try {
        await capture.chooseProduct(dishIndex, productId(product));
      } catch (failure) {
        // the line may be another one now: the calculation on screen is current already
        if (failure instanceof CalculationChanged) {
          onChanged?.();
          onClose();
        }
        throw failure;
      }
      onClose();
      runner.announce(`Выбран продукт «${product.name}». Расчёт обновлён`);
    });

  const products = namesakes.data ?? [];
  // the others may have been hidden or deleted since the calculation was made
  const others = products.filter(product => product.id !== currentId);
  return (
    <FormPage title={catalogText.chooseTitle} testId="choose-product-form" onClose={onClose}>
      <Headline>{choice.productName}</Headline>
      <BodyText muted>{catalogText.chooseExplanation}</BodyText>
      {namesakes.isError ? (
        <Notice
          tone="danger"
          testId="choose-product-error"
          action={
            <GhostButton
              text="Повторить"
              testId="choose-product-retry"
              onClick={async () => {
                await namesakes.refetch();
              }}
            />
          }
        >
          {describeError(namesakes.error)}
        </Notice>
      ) : namesakes.isPending ? (
        <p className="nf-caption" role="status">
          Загружаю…
        </p>
      ) : others.length === 0 ? (
        <EmptyState
          icon="products"
          title="Других вариантов нет"
          message="Других продуктов с этим названием в общей базе сейчас нет. Свои значения можно указать через «Указать свои КБЖУ»."
          testId="choose-product-empty"
        />
      ) : (
        <>
          <SectionHeader title="Варианты" detail={catalogText.products(products.length)} detailTestId="choose-product-count" />
          <RowList testId="choose-product-list">
            {products.map(product => (
              <ProductRow
                key={String(product.id)}
                product={product}
                current={product.id === currentId}
                hint={product.id === currentId ? "Сейчас в расчёте" : "Подставить в расчёт"}
                testId="choose-product-row"
                onClick={() => take(product)}
              />
            ))}
          </RowList>
        </>
      )}
    </FormPage>
  );
}
