import { useState } from "react";
import type { Product } from "../api/catalog";
import { Card, Expander, QualityBadge, Row } from "../components/Containers";
import { MacroLine, NutritionBlock } from "../components/Nutrition";
import { Caption } from "../components/Text";
import * as catalogText from "../lib/catalogText";
import * as nutritionText from "../lib/nutritionText";

// a catalog product in a list: per 100 g on the right, macros under the name
export function ProductRow({
  product,
  hint,
  testId,
  onClick,
}: {
  product: Product;
  hint?: string | undefined;
  testId?: string | undefined;
  onClick: () => unknown;
}) {
  return (
    <Row
      title={product.name}
      trailing={catalogText.per100Calories(product.calories, product.dataQuality)}
      trailingCaption="ккал / 100 г"
      description={catalogText.productDescription(product)}
      hint={hint}
      testId={testId}
      onClick={onClick}
      subtitleContent={<MacroLine protein={product.proteinGrams} fat={product.fatGrams} carbs={product.carbohydratesGrams} />}
    />
  );
}

// nutrition per 100 g of a catalog product with its source on demand
export function ProductCard({ product, testId }: { product: Product; testId?: string | undefined }) {
  const [sourceShown, setSourceShown] = useState(false);
  const name = nutritionText.sourceName(product);
  return (
    <Card testId={testId}>
      <NutritionBlock caption="На 100 г" value={product} estimated={product.dataQuality === "Estimated"} />
      <div className="nf-badges">
        {product.sourceKind !== "" && <Caption>{nutritionText.source(product.sourceKind)}</Caption>}
        <QualityBadge quality={product.dataQuality} />
      </div>
      <Expander
        title="Источник данных"
        expanded={sourceShown}
        onExpandedChange={setSourceShown}
        testId={testId === undefined ? undefined : `${testId}-source`}
      >
        <div className="nf-history">
          {name !== null && <Caption>Источник: {name}</Caption>}
          {product.barcode !== null && product.barcode.trim() !== "" && <Caption className="nf-break-all">Штрихкод: {product.barcode}</Caption>}
          {product.sourceReference !== null && product.sourceReference.trim() !== "" && (
            <Caption className="nf-break-all">Данные источника: {product.sourceReference}</Caption>
          )}
        </div>
      </Expander>
    </Card>
  );
}
