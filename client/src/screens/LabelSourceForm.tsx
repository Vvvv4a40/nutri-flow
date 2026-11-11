import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { Product } from "../api/catalog";
import { analyzeLabel } from "../api/media";
import { capabilitiesQuery } from "../api/queries";
import { AppIcon } from "../components/AppIcon";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card, IconTile, Notice } from "../components/Containers";
import { FormPage } from "../components/FormPage";
import { PhotoButton } from "../components/Photo";
import { BodyText, Headline } from "../components/Text";
import * as labelText from "../lib/labelText";
import { preparePhoto } from "../platform/photo";
import { useRunner } from "../ui/uiContext";
import { ProductForm, type LabelReading } from "./ProductForm";

type PhotoKey = "label-camera" | "label-gallery";

// where the photo of a label comes from and what makes it readable (LabelSourceForm of the blazor client)
export function LabelSourceForm({
  onSaved,
  onClose,
}: {
  // a product came into the catalog and this form is closing: the list under it shows the product
  onSaved: (product: Product) => Promise<void> | void;
  onClose: () => void;
}) {
  const runner = useRunner();
  const capabilities = useQuery(capabilitiesQuery);
  // the fake provider of development reports label photos but cannot read them; the answer then says so
  const canRead = capabilities.data?.supportsLabelPhotos !== false;
  const [error, setError] = useState<string | null>(null);
  // the photo already read waits in memory: the picture from the camera could not be taken again
  const [retry, setRetry] = useState<{ photo: Blob; key: PhotoKey } | null>(null);
  const [reading, setReading] = useState<LabelReading | null>(null);
  const [manual, setManual] = useState(false);
  const cameraButton = useRef<HTMLInputElement>(null);
  const galleryButton = useRef<HTMLInputElement>(null);

  const read = async (photo: Blob, key: PhotoKey) => {
    runner.showProgress(key, "Распознаю этикетку…");
    try {
      const draft = await analyzeLabel(photo);
      setRetry(null);
      setReading({ draft, photo });
    } catch (failed) {
      console.error(failed);
      const failure = labelText.failure(failed);
      setError(failure.message);
      setRetry(failure.canRetry ? { photo, key } : null);
    }
  };

  const picked = (file: File, key: PhotoKey) =>
    runner.run(async () => {
      setError(null);
      setRetry(null);
      let photo: Blob;
      try {
        photo = await preparePhoto(file);
      } catch (failed) {
        console.error(failed);
        setError(labelText.unreadablePhoto);
        return;
      }

      await read(photo, key);
    });

  // the retry button goes away with the failure, so the focus moves first to the button that shows the progress
  const repeat = async () => {
    const waiting = retry;
    if (waiting === null) return;
    (waiting.key === "label-camera" ? cameraButton : galleryButton).current?.focus();
    await runner.run(async () => {
      setError(null);
      await read(waiting.photo, waiting.key);
    });
  };

  return (
    <>
      <FormPage
        title="Фото этикетки"
        testId="label-source"
        onClose={onClose}
        // the picture waiting for another request is lost on leaving; it may not be possible to take it again
        canLeave={
          retry === null
            ? undefined
            : () => runner.confirm("Выйти без фото?", "Снимок не сохранится, значения с него не распознаны.", "Выйти", "Остаться", true)
        }
        footer={
          canRead ? (
            <>
              <PhotoButton
                ref={cameraButton}
                text="Сделать фото"
                camera
                secondary={retry !== null}
                progressKey="label-camera"
                testId="label-camera"
                onPicked={file => picked(file, "label-camera")}
              />
              <PhotoButton
                ref={galleryButton}
                text="Выбрать из галереи"
                secondary
                progressKey="label-gallery"
                testId="label-gallery"
                onPicked={file => picked(file, "label-gallery")}
              />
            </>
          ) : (
            <ActionButton
              text="Заполнить вручную"
              testId="label-manual"
              onClick={() => {
                setManual(true);
              }}
            />
          )
        }
      >
        {/* first on the screen: below the tips it would be under the pinned buttons on a small phone or with a large font */}
        {error !== null && (
          <>
            <div role="alert">
              <Notice
                tone="danger"
                testId="label-error"
                action={
                  <GhostButton
                    text="Заполнить вручную"
                    testId="label-error-manual"
                    onClick={() => {
                      setManual(true);
                    }}
                  />
                }
              >
                {error}
              </Notice>
            </div>
            {retry !== null && <ActionButton text="Повторить распознавание" testId="label-retry" onClick={repeat} />}
          </>
        )}
        {!canRead && (
          <Notice icon="key" testId="label-ai-notice">
            {labelText.unavailable}
          </Notice>
        )}
        <IconTile icon="camera" large />
        <Headline>Пищевая ценность с упаковки</Headline>
        <BodyText muted>Фото отправится в сервис распознавания. Затем вы сверите и при необходимости исправите каждое значение.</BodyText>
        <Card>
          <ul className="nf-tips" role="list">
            {labelText.tips.map(tip => (
              <li key={tip} className="nf-tips__item">
                <AppIcon kind="check" size={18} className="nf-tone-success nf-tips__icon" />
                <span className="nf-text">{tip}</span>
              </li>
            ))}
          </ul>
        </Card>
      </FormPage>

      {reading !== null && (
        <ProductForm
          label={reading}
          onSaved={async product => {
            onClose();
            await onSaved(product);
          }}
          onClose={() => {
            setReading(null);
          }}
        />
      )}

      {manual && (
        <ProductForm
          reason={error === null ? undefined : labelText.manualReason}
          onSaved={async product => {
            onClose();
            await onSaved(product);
          }}
          onClose={() => {
            setManual(false);
          }}
        />
      )}
    </>
  );
}
