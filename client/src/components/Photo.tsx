import { useEffect, useMemo, useState, type Ref } from "react";
import { useRunner } from "../ui/uiContext";
import { GhostButton } from "./Buttons";
import { Notice } from "./Containers";
import { cx } from "./cx";

// a button that opens the system photo picker: the transparent file input covers it, so the tap reaches the input
// itself (a picker opened from script is refused on ios). capture opens the camera on a phone, without it the same
// input offers the gallery. the choice cannot be a step of runner.run: the browser does not always report a closed picker
export function PhotoButton({
  text,
  camera = false,
  secondary = false,
  progressKey,
  testId,
  onPicked,
  ref,
}: {
  text: string;
  camera?: boolean;
  secondary?: boolean;
  // runner.showProgress(key, text) shows its text on this button while the photo is read
  progressKey?: string | undefined;
  testId?: string | undefined;
  onPicked: (photo: File) => unknown;
  ref?: Ref<HTMLInputElement>;
}) {
  const runner = useRunner();
  const shown = progressKey !== undefined && runner.progressKey === progressKey && runner.progressText !== null ? runner.progressText : text;
  return (
    <label className={cx("nf-button", secondary ? "nf-button--secondary" : "nf-button--primary", "nf-photo-button")}>
      <input
        ref={ref}
        type="file"
        className="nf-photo-button__input"
        accept="image/*"
        capture={camera ? "environment" : undefined}
        aria-label={shown}
        data-testid={testId}
        onChange={event => {
          const input = event.currentTarget;
          const photo = input.files?.[0];
          // choosing the same photo again has to report a change too
          input.value = "";
          if (photo !== undefined && !runner.isBusy) void onPicked(photo);
        }}
      />
      <span aria-hidden="true">{shown}</span>
    </label>
  );
}

// the photo next to the values it has to be compared with. small by default, so the fields stay on the screen;
// enlarged it scrolls, a table of small print has to be readable. what was recognised does not depend on it
export function LabelPhoto({ photo }: { photo: Blob }) {
  // a blob url keeps megabytes of the photo out of the markup
  const url = useMemo(() => URL.createObjectURL(photo), [photo]);
  const [enlarged, setEnlarged] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(
    () => () => {
      URL.revokeObjectURL(url);
    },
    [url],
  );

  return (
    <div className="nf-label-photo">
      {failed ? (
        <Notice testId="label-photo-error">Не удалось показать фото. Сверьте значения с упаковкой.</Notice>
      ) : (
        <>
          <div
            className={cx("nf-label-photo__frame", enlarged && "nf-label-photo__frame--enlarged")}
            tabIndex={enlarged ? 0 : undefined}
            role={enlarged ? "group" : undefined}
            aria-label={enlarged ? "Увеличенное фото этикетки" : undefined}
          >
            <img
              className="nf-label-photo__image"
              src={url}
              alt="Фото этикетки"
              data-testid="label-photo"
              onError={() => {
                setFailed(true);
              }}
            />
          </div>
          <GhostButton
            text={enlarged ? "Показать мельче" : "Посмотреть крупнее"}
            className="nf-label-photo__toggle"
            testId="label-photo-toggle"
            onClick={() => {
              setEnlarged(value => !value);
            }}
          />
        </>
      )}
    </div>
  );
}
