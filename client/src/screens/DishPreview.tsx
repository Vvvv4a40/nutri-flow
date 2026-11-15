import { useState } from "react";
import type { components } from "../api/schema";
import { Badge, Card, Expander, QualityBadge } from "../components/Containers";
import { MacroLine, NutritionBlock } from "../components/Nutrition";
import { BodyText, Caption, Headline, SectionHeader } from "../components/Text";
import * as captureText from "../lib/captureText";
import * as catalogText from "../lib/catalogText";
import * as nutritionText from "../lib/nutritionText";

type Dish = components["schemas"]["DishPreviewResponse"];
type Ingredient = components["schemas"]["IngredientPreviewResponse"];
type Nutrition = components["schemas"]["NutritionResponse"];

const exact = (quality: string | null | undefined) => quality === "Exact" || quality === "Verified";

// one dish of the calculation: the portion first, then the dish and per 100 g, composition and sources on demand
export function DishPreview({ dish }: { dish: Dish }) {
  const [sourcesShown, setSourcesShown] = useState(false);
  const single = captureText.isSingleProduct(dish);
  // a single product without nutrition has nothing to total yet; «Что проверить» above offers to add it
  const missing = single && dish.ingredients[0]?.resolvedProduct == null;
  const sources = dish.ingredients.flatMap(ingredient => (ingredient.resolvedProduct == null ? [] : [ingredient.resolvedProduct]));

  return (
    <Card className="nf-dish-preview" testId="draft-dish">
      <div className="nf-dish-preview__heading">
        <Headline>{dish.name}</Headline>
        {!single && (
          <div className="nf-badges">
            <Caption>{captureText.finalWeight(dish.finalWeightInGrams)}</Caption>
            <OptionalQuality quality={dish.finalWeightQuality} />
          </div>
        )}
      </div>

      {dish.portions.map((portion, index) => (
        <div key={index} className="nf-portion" data-testid="draft-portion">
          <NutritionBlock caption="Ваша порция" value={portion.nutrition} className="nf-nutrition--large" />
          <div className="nf-badges">
            <Caption>{captureText.portionWeight(portion)}</Caption>
            <OptionalQuality quality={exact(portion.weightQuality) ? portion.nutritionQuality : portion.weightQuality} />
          </div>
        </div>
      ))}

      {!missing && (
        <div className="nf-totals">
          {captureText.isWholeDishEaten(dish) ? (
            <Total title="На 100 г" nutrition={dish.nutritionPer100Grams} quality={dish.nutritionPer100GramsQuality} wide />
          ) : (
            <>
              <Total title="Всё блюдо" nutrition={dish.totalNutrition} quality={dish.totalNutritionQuality} />
              <Total title="На 100 г" nutrition={dish.nutritionPer100Grams} quality={dish.nutritionPer100GramsQuality} />
            </>
          )}
        </div>
      )}

      {!single ? (
        <>
          <SectionHeader title="Состав" detail={dish.ingredients.length > 0 ? String(dish.ingredients.length) : undefined} />
          {dish.ingredients.length === 0 ? (
            <Caption>Состав пока неизвестен.</Caption>
          ) : (
            <ul className="nf-ingredients" role="list" data-testid="draft-ingredients">
              {dish.ingredients.map((ingredient, index) => (
                <IngredientLine key={index} ingredient={ingredient} />
              ))}
            </ul>
          )}
        </>
      ) : (
        dish.ingredients[0]?.resolvedProduct?.dataQuality === "Estimated" && (
          <div className="nf-badges">
            <Badge text="≈ КБЖУ" spokenText="оценочные КБЖУ продукта" tone="warning" />
          </div>
        )
      )}

      {sources.length > 0 && (
        <Expander title="Источники данных" expanded={sourcesShown} onExpandedChange={setSourcesShown} testId="draft-sources-toggle">
          <div className="nf-history">
            {sources.map((product, index) => (
              <div key={index} className="nf-history__item">
                <BodyText strong>{product.name}</BodyText>
                <Caption>{captureText.productSource(product)}</Caption>
                <p className="nf-caption">
                  <span aria-hidden="true">На 100 г: {nutritionText.nutrition(product)}</span>
                  <span className="nf-visually-hidden">На 100 граммов: {nutritionText.spokenNutrition(product)}</span>
                </p>
                {catalogText.sourceLink(product) !== null && (
                  <Caption className="nf-break-all">{catalogText.sourceLink(product)}</Caption>
                )}
              </div>
            ))}
          </div>
        </Expander>
      )}
    </Card>
  );
}

// an unknown quality is left out here, not shown as unchecked data
function OptionalQuality({ quality }: { quality: string | null | undefined }) {
  return quality == null ? null : <QualityBadge quality={quality} />;
}

function Total({
  title,
  nutrition,
  quality,
  wide = false,
}: {
  title: string;
  nutrition: Nutrition | null | undefined;
  quality: string | null | undefined;
  wide?: boolean;
}) {
  return (
    <div className={wide ? "nf-total nf-total--wide" : "nf-total"}>
      <p className="nf-overline">{title}</p>
      {nutrition == null ? (
        <Caption>неизвестно</Caption>
      ) : (
        <>
          <p className="nf-total__calories">
            <span className="nf-total__number" aria-hidden="true">
              {nutritionText.kilocalories(nutrition.calories)}
            </span>
            <span className="nf-total__unit" aria-hidden="true">
              ккал
            </span>
            <span className="nf-visually-hidden">{nutritionText.amount(nutrition.calories)} килокалорий</span>
          </p>
          <MacroLine protein={nutrition.proteinGrams} fat={nutrition.fatGrams} carbs={nutrition.carbohydratesGrams} />
        </>
      )}
      <OptionalQuality quality={quality} />
    </div>
  );
}

function IngredientLine({ ingredient }: { ingredient: Ingredient }) {
  const product = ingredient.resolvedProduct ?? null;
  const flagged = !exact(ingredient.weightQuality) || product === null || product.dataQuality === "Estimated";
  return (
    <li className="nf-ingredient" data-testid="draft-ingredient">
      <div className="nf-ingredient__text">
        <span className="nf-text nf-text--strong">{product?.name ?? ingredient.productName}</span>
        <span className="nf-caption">{captureText.ingredientWeightText(ingredient)}</span>
        {flagged && (
          <span className="nf-badges">
            {product === null && <Badge text="нет КБЖУ" spokenText="нет пищевой ценности" tone="warning" />}
            {!exact(ingredient.weightQuality) && <QualityBadge quality={ingredient.weightQuality} />}
            {product?.dataQuality === "Estimated" && <Badge text="≈ КБЖУ" spokenText="оценочные КБЖУ продукта" tone="warning" />}
          </span>
        )}
      </div>
      {product !== null && ingredient.nutrition != null && (
        <span className="nf-text nf-text--strong nf-ingredient__value">
          <span aria-hidden="true">{nutritionText.kilocalories(ingredient.nutrition.calories)} ккал</span>
          <span className="nf-visually-hidden">{nutritionText.amount(ingredient.nutrition.calories)} килокалорий</span>
        </span>
      )}
    </li>
  );
}
