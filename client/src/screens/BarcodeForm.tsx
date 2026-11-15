import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { refreshProducts, type Product } from "../api/catalog";
import { findByBarcode } from "../api/media";
import { ActionButton, GhostButton } from "../components/Buttons";
import { IconTile, Notice } from "../components/Containers";
import { Field } from "../components/Fields";
import { FormPage } from "../components/FormPage";
import { PhotoButton } from "../components/Photo";
import { BodyText, Headline } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as catalogText from "../lib/catalogText";
import { BarcodeReaderUnavailable, readBarcode } from "../platform/barcode";
import { useRunner } from "../ui/uiContext";
import { useFocusLater } from "../ui/useFocusLater";
import { ProductForm } from "./ProductForm";
import { ProductCard } from "./ProductParts";
import { ProductPortionForm } from "./ProductPortionForm";

type PhotoKey = "barcode-camera" | "barcode-gallery";

// a product by the photo of its barcode, or by the digits under it: the catalog first, then open food facts
// (BarcodeForm of the blazor client)
export function BarcodeForm({
  capture,
  date,
  onStarted,
  onProductAdded,
  onClose,
}: {
  capture: CaptureState;
  // the day shown in the diary; a portion goes there
  date: string;
  // a calculation is ready: the host opens the food input with it
  onStarted: () => void;
  // a product typed in by hand came into the catalog and this form is closing
  onProductAdded: () => Promise<void> | void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const client = useQueryClient();
  const focusLater = useFocusLater();
  const [code, setCode] = useState("");
  const [searched, setSearched] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<Product | null>(null);
  const [missing, setMissing] = useState(false);
  const [unread, setUnread] = useState(false);
  const [portion, setPortion] = useState(false);
  const [manual, setManual] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // the number of the latest lookup; an answer to an older one is dropped
  const lookups = useRef(0);

  // the result replaces the old one silently; the focus brings a screen reader to it, the announcement follows it
  const showResult = (product: Product | null, wasUnread: boolean) => {
    focusLater(
      () => (product === null ? result.current : title.current),
      () => {
        runner.announce(product !== null ? `Найден продукт «${product.name}»` : wasUnread ? catalogText.barcodeUnread : "Продукт не найден");
      },
    );
  };

  const lookUp = async (digits: string) => {
    // the answer for the previous code must not pass for this one while the request runs
    setFound(null);
    setMissing(false);
    setUnread(false);
    const number = ++lookups.current;
    let product: Product | null;
    try {
      product = await findByBarcode(digits);
    } catch (failed) {
      if (number !== lookups.current) return;
      throw catalogText.barcodeError(failed);
    }

    // the digits changed while the request ran: its answer is about a code no longer in the field
    if (number !== lookups.current) return;

    setFound(product);
    setMissing(product === null);
    setSearched(digits);
    // a product from open food facts is in the catalog now: the list under the form shows it
    if (product !== null) void refreshProducts(client);
    showResult(product, false);
  };

  const picked = (file: File, key: PhotoKey) =>
    runner.run(async () => {
      runner.showProgress(key, "Читаю штрихкод…");
      setUnread(false);
      setMissing(false);
      setError(null);
      let digits: string | null;
      try {
        digits = await readBarcode(file);
      } catch (failed) {
        // without the reader nothing was learned about the photo; a photo the browser cannot open is unreadable
        if (failed instanceof BarcodeReaderUnavailable) throw failed;
        console.error(failed);
        digits = null;
      }

      if (digits === null || catalogText.barcodeProblem(digits) !== null) {
        setFound(null);
        setUnread(true);
        showResult(null, true);
        return;
      }

      setCode(digits);
      runner.showProgress(key, "Ищу продукт…");
      await lookUp(digits);
    });

  const find = async () => {
    const problem = catalogText.barcodeProblem(code);
    if (problem !== null) {
      setError(problem);
      field.current?.focus();
      return;
    }

    const digits = code.trim();
    await runner.run(async () => {
      runner.showProgress("barcode-find", "Ищу продукт…");
      await lookUp(digits);
    });
  };

  return (
    <>
      <FormPage
        title="Штрихкод"
        testId="barcode-form"
        onClose={onClose}
        footer={
          found === null ? (
            <>
              <PhotoButton
                text="Сфотографировать"
                camera
                progressKey="barcode-camera"
                testId="barcode-camera"
                onPicked={file => picked(file, "barcode-camera")}
              />
              <PhotoButton
                text="Выбрать из галереи"
                secondary
                progressKey="barcode-gallery"
                testId="barcode-gallery"
                onPicked={file => picked(file, "barcode-gallery")}
              />
            </>
          ) : (
            <ActionButton
              text="Записать порцию"
              testId="barcode-portion"
              onClick={() => {
                setPortion(true);
              }}
            />
          )
        }
      >
        <div className="nf-barcode-result" tabIndex={-1} ref={result}>
          {found !== null ? (
            <>
              <h2 className="nf-headline nf-barcode-result__title" tabIndex={-1} data-testid="barcode-product-name" ref={title}>
                {found.name}
              </h2>
              <Notice icon="check" tone="success" testId="barcode-found">
                Продукт добавлен в каталог. Сверьте значения с упаковкой.
              </Notice>
              <ProductCard product={found} reportable testId="barcode-product" />
            </>
          ) : missing ? (
            <Notice
              testId="barcode-missing"
              action={
                <GhostButton
                  text="Добавить вручную"
                  testId="barcode-add-manual"
                  onClick={() => {
                    setManual(true);
                  }}
                />
              }
            >
              {catalogText.barcodeNotFound}
            </Notice>
          ) : (
            unread && <Notice testId="barcode-unread">{catalogText.barcodeUnread}</Notice>
          )}
        </div>
        {found === null && (
          <>
            <IconTile icon="barcode" large />
            <Headline>Сфотографируйте штрихкод</Headline>
            <BodyText muted>Штрихкод крупно, ровно и без бликов. Продукт найдётся в открытой базе Open Food Facts, нужен интернет.</BodyText>
            <Field
              ref={field}
              label="Или введите цифры под штрихкодом"
              placeholder="Например, 4600000000000"
              digits
              plain
              maxLength={20}
              enterKeyHint="search"
              error={error}
              testId="barcode-input"
              value={code}
              onChange={value => {
                // the result of the old digits must not stay under new ones, nor arrive after them
                lookups.current++;
                setCode(value);
                setError(null);
                setFound(null);
                setMissing(false);
                setUnread(false);
              }}
              onEnter={find}
            />
            {code.trim() !== "" && <ActionButton text="Найти по цифрам" secondary progressKey="barcode-find" testId="barcode-find" onClick={find} />}
          </>
        )}
      </FormPage>

      {portion && found !== null && (
        <ProductPortionForm
          capture={capture}
          product={found}
          date={date}
          // the calculation opens in the food input, this form goes with the portion form
          onStarted={() => {
            onClose();
            onStarted();
          }}
          onClose={() => {
            setPortion(false);
          }}
        />
      )}

      {manual && (
        <ProductForm
          initialBarcode={searched}
          onSaved={async () => {
            onClose();
            await onProductAdded();
          }}
          onClose={() => {
            setManual(false);
          }}
        />
      )}
    </>
  );
}
