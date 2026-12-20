import { useRef, useState } from "react";
import type { Product } from "../api/catalog";
import { ActionButton, GhostButton, Pressable } from "../components/Buttons";
import { EmptyState, IconTile, Notice, RowList } from "../components/Containers";
import { Field } from "../components/Fields";
import { Caption, SectionHeader, Spinner } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as catalogText from "../lib/catalogText";
import { useRunner } from "../ui/uiContext";
import { useDelayed } from "../ui/useDelayed";
import { useFocusLater } from "../ui/useFocusLater";
import { BarcodeForm } from "./BarcodeForm";
import { LabelSourceForm } from "./LabelSourceForm";
import { ProductForm } from "./ProductForm";
import { ProductRow } from "./ProductParts";
import { ProductPortionForm } from "./ProductPortionForm";
import { useProductSearch } from "./useProductSearch";

function ProductList({
  title,
  products,
  testId,
  countTestId,
  onChoose,
}: {
  title: string;
  products: readonly Product[];
  testId: string;
  countTestId: string;
  onChoose: (product: Product) => void;
}) {
  return (
    <>
      <SectionHeader title={title} detail={catalogText.products(products.length)} detailTestId={countTestId} />
      <RowList testId={testId}>
        {products.map(product => (
          <ProductRow
            key={String(product.id)}
            product={product}
            hint="Добавить порцию в дневник"
            testId="product-row"
            onClick={() => {
              onChoose(product);
            }}
          />
        ))}
      </RowList>
    </>
  );
}

// the catalog: the own products without a query, the whole shared catalog with one, ways to add a product and
// a portion of the chosen one
export function ProductsScreen({
  capture,
  date,
  onStarted,
}: {
  capture: CaptureState;
  // the day shown in the diary; a portion goes there
  date: string;
  // a calculation is ready: the host opens the food input with it
  onStarted: () => void;
}) {
  const runner = useRunner();
  const search = useProductSearch();
  const focusLater = useFocusLater();
  const searchField = useRef<HTMLInputElement>(null);
  const [portion, setPortion] = useState<Product | null>(null);
  const [manualName, setManualName] = useState<string | null>(null);
  const [label, setLabel] = useState(false);
  const [barcode, setBarcode] = useState(false);
  const products = search.results;
  const slow = useDelayed(products === null && !search.failed, 250);

  // the search text is often the name of the missing product
  const openManual = (query: string) => {
    setManualName(query.trim());
  };

  const onProductAdded = async () => {
    const openerGone = products?.length === 0;
    await search.searchNow();
    const announce = () => {
      runner.announce("Продукт добавлен в каталог");
    };
    // «Добавить «…»» of the empty result is gone with it
    if (openerGone) focusLater(() => searchField.current, announce);
    else announce();
  };

  return (
    <>
      <Field
        ref={searchField}
        accessibleLabel="Поиск продукта по названию"
        placeholder="Найти в каталоге"
        maxLength={200}
        enterKeyHint="search"
        testId="product-search"
        value={search.query}
        onChange={search.setQuery}
        onEnter={search.searchNow}
      />

      <SectionHeader title="Добавить продукт" />
      <div className="nf-methods-frame">
        <div className="nf-methods">
          <Pressable
            className="nf-method"
            description="Вручную"
            hint="Перенести пищевую ценность с упаковки"
            testId="product-add-manual"
            onClick={() => {
              openManual(search.query);
            }}
          >
            <IconTile icon="edit" />
            <span className="nf-method__title">Вручную</span>
          </Pressable>
          <Pressable
            className="nf-method"
            description="Этикетка"
            hint="Добавить продукт по фото этикетки"
            testId="product-add-photo"
            onClick={() => {
              setLabel(true);
            }}
          >
            <IconTile icon="camera" />
            <span className="nf-method__title">Этикетка</span>
          </Pressable>
          <Pressable
            className="nf-method"
            description="Штрихкод"
            hint="Найти продукт по цифрам штрихкода в Open Food Facts"
            testId="product-add-barcode"
            onClick={() => {
              setBarcode(true);
            }}
          >
            <IconTile icon="barcode" />
            <span className="nf-method__title">Штрихкод</span>
          </Pressable>
        </div>
      </div>

      {/* the number of results follows typing, a screen reader hears it without leaving the field */}
      <p className="nf-visually-hidden" role="status">
        {catalogText.searchSummary(search)}
      </p>
      {search.failed ? (
        <Notice
          tone="danger"
          testId="product-search-error"
          action={<GhostButton text="Повторить поиск" testId="product-search-retry" onClick={search.searchNow} />}
        >
          Не удалось выполнить поиск. Проверьте подключение к интернету и повторите.
        </Notice>
      
      ) : products === null ? (
        slow && (
          <div className="nf-loading" role="status" data-testid="product-loading">
            <Spinner />
            <Caption>Загружаю продукты…</Caption>
          </div>
        )
      ) : products.length === 0 && search.resultsQuery !== "" ? (
        <EmptyState
          icon="search"
          title="Ничего не найдено"
          message={catalogText.nothingFound(search.resultsQuery)}
          testId="product-search-empty"
          action={
            <ActionButton
              text={`Добавить «${search.resultsQuery}»`}
              secondary
              testId="product-search-add"
              onClick={() => {
                openManual(search.resultsQuery);
              }}
            />
          }
        />
      ) : products.length === 0 ? (
        <EmptyState
          icon="products"
          title="Пока нет своих продуктов"
          message={catalogText.noOwnProducts}
          testId="product-catalog-empty"
        />
      ) : search.sections !== null ? (
        <>
          {search.sections.recent.length > 0 && (
            <ProductList
              title="Недавние"
              products={search.sections.recent}
              testId="product-recent"
              countTestId="product-recent-count"
              onChoose={setPortion}
            />
          )}
          {search.sections.added.length > 0 && (
            <ProductList title="Мои" products={search.sections.added} testId="product-mine" countTestId="product-mine-count" onChoose={setPortion} />
          )}
        </>
      ) : (
        <ProductList
          title="Каталог"
          products={products}
          testId="product-results"
          countTestId="product-results-count"
          onChoose={setPortion}
        />
      )}

      {portion !== null && (
        <ProductPortionForm
          capture={capture}
          product={portion}
          date={date}
          onStarted={onStarted}
          onClose={() => {
            setPortion(null);
          }}
        />
      )}

      {label && (
        <LabelSourceForm
          onSaved={onProductAdded}
          onClose={() => {
            setLabel(false);
          }}
        />
      )}

      {barcode && (
        <BarcodeForm
          capture={capture}
          date={date}
          onStarted={onStarted}
          onProductAdded={onProductAdded}
          onClose={() => {
            setBarcode(false);
          }}
        />
      )}

      {manualName !== null && (
        <ProductForm
          initialName={manualName}
          onSaved={onProductAdded}
          onClose={() => {
            setManualName(null);
          }}
        />
      )}
    </>
  );
}
