import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { capabilitiesQuery } from "../api/queries";
import { ActionButton, GhostButton } from "../components/Buttons";
import { Card, EmptyState, Notice, Row, RowList } from "../components/Containers";
import { TextArea } from "../components/Fields";
import { BodyText, Caption, Overline, SectionHeader } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import * as captureText from "../lib/captureText";
import { today } from "../lib/dates";
import { describeError } from "../ui/describeError";
import { useEmitter, useRunner } from "../ui/uiContext";
import { MealReview } from "./MealReview";
import { ReviewWeightForm } from "./ReviewWeightForm";

// own nutrition of a line needs the product form, which comes with the products and dishes section
const canEnterNutrition = false;

// food input: the description or a clarification, its saved text and the calculation (CaptureScreen of the blazor client).
// the state lives in the app, so leaving the section keeps both
export function CaptureScreen({
  capture,
  date,
  focusReview,
  onOpenProducts,
  onOpenDishes,
}: {
  capture: CaptureState;
  // the day shown in the diary; a new description goes there
  date: string;
  // the host opened this screen for a calculation made elsewhere: its sum is read first
  focusReview?: boolean;
  onOpenProducts: () => void;
  onOpenDishes: () => void;
}) {
  const runner = useRunner();
  useEmitter(capture);
  const capabilities = useQuery(capabilitiesQuery);
  const [error, setError] = useState<string | null>(null);
  const [editingWeight, setEditingWeight] = useState<captureText.ReviewLine | null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const reviewSection = useRef<HTMLElement>(null);
  // where the focus goes after the next render, when the control that had it is gone
  const pendingFocus = useRef<"review" | "editor" | null>(focusReview === true ? "review" : null);
  const announcedSaveFailure = useRef(capture.saveFailed);

  useEffect(() => {
    void capture.load().then(() => {
      capture.open(date);
    });
  }, [capture, date]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    if (target === "review" && reviewSection.current !== null) {
      pendingFocus.current = null;
      reviewSection.current.focus();
    } else if (target === "editor" && editor.current !== null) {
      pendingFocus.current = null;
      editor.current.focus();
    }
  });

  // the status under the field changes silently, a failed save has to be heard once
  useEffect(() => {
    if (capture.saveFailed && !announcedSaveFailure.current) runner.announce(captureText.saveFailed);
    announcedSaveFailure.current = capture.saveFailed;
  });

  if (capture.loadError !== null) {
    return (
      <div role="alert">
        <EmptyState
          icon="warning"
          title="Не удалось открыть сохранённый ввод"
          message={describeError(capture.loadError)}
          testId="input-error"
          action={
            <ActionButton
              text="Повторить"
              testId="input-retry"
              onClick={async () => {
                await capture.load();
                capture.open(date);
              }}
            />
          }
        />
      </div>
    );
  }

  // the saved input is read at start, this lasts as long as one request
  if (!capture.loaded) return null;

  const session = capture.session;
  const now = today();

  const submit = async () => {
    if (capture.text.trim() === "" && !capture.blocked) {
      setError(session === null ? captureText.descriptionError : captureText.clarificationError);
      editor.current?.focus();
      return;
    }

    await runner.run(async () => {
      await capture.submit(text => {
        runner.showProgress("capture-submit", text);
      });
      // the calculation appears above the emptied field
      pendingFocus.current = "review";
    });
  };

  // one tap on a line of the calculation: the weight is what usually needs a fix
  const lineActions = (line: captureText.ReviewLine) =>
    runner.run(async () => {
      const action = await runner.choose(line.name, "Отмена", "Убрать из записи", "Изменить вес");
      if (action === "Изменить вес") {
        setEditingWeight(line);
      } else if (action === "Убрать из записи") {
        try {
          await capture.removeDish(line.dishIndex);
        } finally {
          // the row that opened the sheet is gone; without a calculation the field is the next step
          pendingFocus.current = capture.session === null ? "editor" : "review";
          capture.open(date);
        }
      }
    });

  const restart = () =>
    runner.run(async () => {
      if (
        await runner.confirm(
          "Начать заново?",
          "Текущий расчёт не подтверждён и будет закрыт. Дневник не изменится.",
          "Начать заново",
          "Оставить",
          true,
        )
      ) {
        capture.restart();
        capture.open(date);
        pendingFocus.current = "editor";
      }
    });

  const restore = () =>
    runner.run(async () => {
      await capture.restoreDraft((title, message, accept) => runner.confirm(title, message, accept, "Оставить"));
      if (!capture.blocked) pendingFocus.current = "editor";
    });

  const discard = () =>
    runner.run(async () => {
      if (
        await runner.confirm(
          "Удалить сохранённый текст?",
          "Будет удалён только неотправленный текст. Дневник, продукты и блюда останутся.",
          "Удалить",
          "Оставить",
          true,
        )
      ) {
        capture.discardDraft();
        capture.open(date);
        pendingFocus.current = "editor";
      }
    });

  const pending = capture.pendingDraft;

  return (
    <>
      {session !== null && !captureText.isDish(session) && (
        <MealReview
          ref={reviewSection}
          session={session}
          canEnterNutrition={canEnterNutrition}
          // the same switch as free text: without a recognition service the server cannot estimate either
          canEstimate={capabilities.data?.supportsFreeText !== false}
          onLine={lineActions}
          onEstimate={() =>
            runner.run(async () => {
              await capture.estimateMissing();
            })
          }
        />
      )}

      {capture.blocked ? (
        // a choice about the saved text comes first, the input waits for it
        <Card className="nf-capture-recovery" testId="input-draft-recovery">
          <BodyText>{capture.draftProblem ?? "Остался неотправленный текст другой записи."}</BodyText>
          {pending !== null ? (
            <>
              <div className="nf-capture-recovery__draft">
                <Caption>{captureText.draftContext(pending, now)}</Caption>
                <BodyText muted className="nf-capture-recovery__text" testId="input-draft-text">
                  {pending.text}
                </BodyText>
              </div>
              <ActionButton text="Восстановить текст" testId="input-draft-restore" onClick={restore} />
            </>
          ) : (
            <ActionButton
              text="Повторить чтение"
              secondary
              testId="input-draft-reload"
              onClick={() => {
                capture.reloadDraft();
                if (!capture.blocked) pendingFocus.current = "editor";
              }}
            />
          )}
          <GhostButton text="Удалить сохранённый текст" danger testId="input-draft-discard" onClick={discard} />
        </Card>
      ) : (
        <>
          {session === null && <Caption testId="input-context">{captureText.context(capture.purpose, capture.date, now)}</Caption>}

          {capabilities.data?.supportsFreeText === false && (
            <Notice icon="key" testId="input-ai-notice">
              {captureText.noRecognition}
            </Notice>
          )}

          {/* a correction of a ready calculation is a short remark, not a new description */}
          <div className={`nf-panel nf-composer${session !== null ? " nf-composer--compact" : ""}`}>
            {session !== null && captureText.isDish(session) && <Overline>Уточнение</Overline>}
            <TextArea
              ref={editor}
              rows={session === null ? 6 : 2}
              maxLength={captureText.maximumLength}
              accessibleLabel={session === null ? "Описание еды" : "Уточнение"}
              placeholder={captureText.placeholder(session !== null, capture.purpose)}
              value={capture.text}
              error={error}
              className="nf-composer__text"
              testId="input-description"
              onChange={value => {
                setError(null);
                capture.setText(value);
              }}
            />
            <div className="nf-composer__tools">
              <Caption className="nf-composer__status" tone={capture.saveFailed ? "danger" : undefined} testId="input-save-status">
                {capture.saveStatus}
              </Caption>
              {capture.saveFailed && (
                <GhostButton
                  text="Повторить сохранение"
                  className="nf-composer__retry"
                  testId="input-draft-retry"
                  onClick={() =>
                    runner.run(() => {
                      capture.retrySave();
                    })
                  }
                />
              )}
              <Caption className="nf-composer__count">{captureText.counter(capture.text.length)}</Caption>
            </div>
            {/* while the calculation waits for answers, sending them is the main step */}
            {(session?.canConfirm !== true || capture.text.trim() !== "") && (
              <ActionButton
                text={session === null ? "Разобрать описание" : "Отправить уточнение"}
                secondary={session?.canConfirm === true}
                progressKey="capture-submit"
                testId="input-submit"
                onClick={submit}
              />
            )}
          </div>

          {session === null ? (
            // the manual ways need no recognition: a catalog product or a saved dish
            <>
              <SectionHeader title="Или без описания" />
              <RowList testId="input-alternatives">
                <Row
                  title="Продукт из каталога"
                  subtitle="Найти и указать вес порции"
                  icon="products"
                  description="Продукт из каталога, найти и указать вес порции"
                  testId="input-manual-product"
                  onClick={onOpenProducts}
                />
                <Row
                  title="Моё блюдо"
                  subtitle="Порция сохранённого блюда"
                  icon="dishes"
                  description="Моё блюдо, порция сохранённого блюда"
                  testId="input-saved-dishes"
                  onClick={onOpenDishes}
                />
              </RowList>
            </>
          ) : (
            <GhostButton text="Начать запись заново" danger className="nf-capture-restart" testId="draft-restart" onClick={restart} />
          )}
        </>
      )}

      {editingWeight !== null && (
        <ReviewWeightForm
          capture={capture}
          line={editingWeight}
          onClose={() => {
            setEditingWeight(null);
          }}
        />
      )}
    </>
  );
}
