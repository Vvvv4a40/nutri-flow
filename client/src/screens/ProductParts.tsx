import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshProducts, reportProduct, type Product, type ReportReason } from "../api/catalog";
import { ApiException } from "../api/errors";
import { GhostButton } from "../components/Buttons";
import { Badge, Card, Expander, Notice, QualityBadge, Row } from "../components/Containers";
import { MacroLine, NutritionBlock } from "../components/Nutrition";
import { Caption } from "../components/Text";
import * as catalogText from "../lib/catalogText";
import * as nutritionText from "../lib/nutritionText";
import { useRunner } from "../ui/uiContext";

// a catalog product in a list: per 100 g on the right, macros and where it comes from under the name
// current: the product the calculation has now, among products of the same name
export function ProductRow({
  product,
  current = false,
  hint,
  testId,
  onClick,
}: {
  product: Product;
  current?: boolean;
  hint?: string | undefined;
  testId?: string | undefined;
  onClick: () => unknown;
}) {
  const labels = [
    ...(current ? [{ text: "в расчёте", spoken: "Сейчас в расчёте", tone: "accent" as const }] : []),
    ...catalogText.productLabels(product),
  ];
  return (
    <Row
      title={product.name}
      trailing={catalogText.per100Calories(product.calories, product.dataQuality)}
      trailingCaption="ккал / 100 г"
      description={catalogText.productDescription(product, current ? ["Сейчас в расчёте"] : [])}
      hint={hint}
      testId={testId}
      onClick={onClick}
      subtitleContent={
        <>
          <MacroLine protein={product.proteinGrams} fat={product.fatGrams} carbs={product.carbohydratesGrams} />
          {labels.length > 0 && (
            // the row is named by its description, so the labels only have to be seen
            <span className="nf-badges nf-row__badges" aria-hidden="true" data-testid="product-labels">
              {labels.map(label => (
                <Badge key={label.text} text={label.text} tone={label.tone} />
              ))}
            </span>
          )}
        </>
      }
    />
  );
}

// nutrition per 100 g of a catalog product with its source on demand. reportable: the card shows a product chosen
// from the shared catalog, so a mistake in it can be reported
export function ProductCard({ product, reportable = false, testId }: { product: Product; reportable?: boolean; testId?: string | undefined }) {
  const runner = useRunner();
  const client = useQueryClient();
  const [sourceShown, setSourceShown] = useState(false);
  // a sent report stays on the button: sending it again would change nothing
  const [reported, setReported] = useState(false);
  const name = nutritionText.sourceName(product);
  const link = catalogText.sourceLink(product);

  const report = () =>
    runner.run(async () => {
      const reason = await runner.chooseFrom(
        catalogText.reportTitle,
        "Отмена",
        catalogText.reportReasons.map(choice => ({ text: choice.text, role: "default", key: choice.reason })),
      );
      if (reason === null) return;
      try {
        await reportProduct(product, reason as ReportReason);
      } catch (failure) {
        if (failure instanceof ApiException && failure.code === "report_limit") {
          await runner.alert("Жалоба не отправлена", failure.detail ?? "На сегодня жалоб достаточно. Попробуйте завтра.", "Понятно");
          return;
        }
        throw failure;
      }
      setReported(true);
      // the third report hides the product from everyone who did not add it: the lists are read again
      void refreshProducts(client);
      await runner.alert("Жалоба отправлена", catalogText.reportAccepted, "Готово");
    });

  return (
    <Card testId={testId}>
      <NutritionBlock caption="На 100 г" value={product} estimated={product.dataQuality === "Estimated"} />
      <div className="nf-badges">
        {product.sourceKind !== "" && <Caption>{nutritionText.source(product.sourceKind)}</Caption>}
        {/* the order of the row: whose product, then how good its data is */}
        {product.isPersonalVersion ? (
          <Badge text="ваша версия" tone="accent" />
        ) : (
          product.addedByOtherUser && <Badge text="от пользователя" />
        )}
        <QualityBadge quality={product.dataQuality} />
      </div>
      {product.isHidden && (
        <Notice icon="warning" tone="danger" testId="product-hidden">
          {catalogText.hiddenNotice}
        </Notice>
      )}
      {product.isPersonalVersion && (
        <Notice icon="products" tone="accent" testId="product-personal">
          {catalogText.personalVersionNotice}
        </Notice>
      )}
      <Expander
        title="Источник данных"
        expanded={sourceShown}
        onExpandedChange={setSourceShown}
        testId={testId === undefined ? undefined : `${testId}-source`}
      >
        <div className="nf-history">
          {name !== null && <Caption>Источник: {name}</Caption>}
          {product.barcode !== null && product.barcode.trim() !== "" && <Caption className="nf-break-all">Штрихкод: {product.barcode}</Caption>}
          {link !== null && <Caption className="nf-break-all">Данные источника: {link}</Caption>}
        </div>
      </Expander>
      {reportable && catalogText.canReport(product) && (
        <GhostButton
          text={reported ? "Жалоба отправлена" : "Сообщить об ошибке"}
          done={reported}
          className="nf-card__aside"
          testId="product-report"
          onClick={report}
        />
      )}
    </Card>
  );
}
