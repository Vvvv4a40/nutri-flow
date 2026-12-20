import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { capabilitiesQuery } from "../api/queries";
import type { Product } from "../api/catalog";
import { ActionButton, GhostButton, Segmented, type SegmentedOption } from "../components/Buttons";
import { Card, EmptyState, Notice, Row, RowList } from "../components/Containers";
import { TextArea } from "../components/Fields";
import { BodyText, Caption, Overline, SectionHeader } from "../components/Text";
import type { CaptureState } from "../lib/captureState";
import type { VoiceCapture } from "../lib/voiceCapture";
import * as captureText from "../lib/captureText";
import * as catalogText from "../lib/catalogText";
import { today } from "../lib/dates";
import { describeError } from "../ui/describeError";
import { useEmitter, useRunner } from "../ui/uiContext";
import { ChooseProductForm } from "./ChooseProductForm";
import { MealReview } from "./MealReview";
import { DishBuilderForm } from "./DishBuilderForm";
import { ProductForm } from "./ProductForm";
import { ReviewWeightForm } from "./ReviewWeightForm";
import { SessionPreview } from "./SessionPreview";
import { VoiceInput } from "./VoiceInput";

const purposes: readonly SegmentedOption[] = [
  { text: "В дневник", testId: "input-purpose-diary" },
  { text: "Создать блюдо", testId: "input-purpose-dish" },
];

// a product for an ingredient of the calculation: its exact name, the estimate the user corrects and the line whose
// ingredient it is (null when the name is not one of an ingredient)
type ProductRequest = { name: string; initial: Product | null; dishIndex: number | null };

// food input: the description or a clarification, its saved text and the calculation (CaptureScreen of the blazor client).
// the state lives in the app, so leaving the section keeps both
export function CaptureScreen({
  capture,
  voice,
  date,
  focusReview,
  onOpenProducts,
  onOpenDishes,
}: {
  capture: CaptureState;
  // the voice input of the same text; it outlives the screen like the text itself
  voice: VoiceCapture;
  // the day shown in the diary; a new description goes there
  date: string;
  // the host opened this screen for a calculation made elsewhere: its sum is read first
  focusReview?: boolean;
  onOpenProducts: () => void;
  onOpenDishes: () => void;
}) {
  const runner = useRunner();
  useEmitter(capture);
  useEmitter(voice);
  const capabilities = useQuery(capabilitiesQuery);
  const [error, setError] = useState<string | null>(null);
  const [editingWeight, setEditingWeight] = useState<captureText.ReviewLine | null>(null);
  const [productRequest, setProductRequest] = useState<ProductRequest | null>(null);
  const [buildingDish, setBuildingDish] = useState(false);
  const [choosing, setChoosing] = useState<{ dishIndex: number; choice: captureText.ProductChoice } | null>(null);
  const statusCard = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const reviewSection = useRef<HTMLElement>(null);
  // where the focus goes after the next render, when the control that had it is gone
  const pendingFocus = useRef<"review" | "editor" | null>(focusReview === true ? "review" : null);
  const announcedSaveFailure = useRef(capture.saveFailed);
  const voiceBusy = voice.phase !== "idle";
  const loaded = capture.loaded;

  useEffect(() => {
    void capture.load();
  }, [capture]);

  useEffect(() => {
    if (loaded && !voiceBusy) capture.open(date);
  }, [capture, date, loaded, voiceBusy]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (target === null) return;
    const review = reviewSection.current ?? statusCard.current;
    if (target === "review" && review !== null) {
      pendingFocus.current = null;
      review.focus();
    } else if (target === "editor") {
      // without recognition there is no field: the first manual way is the next step
      const next = editor.current ?? document.querySelector<HTMLElement>('[data-testid="input-alternatives"] button');
      if (next !== null) {
        pendingFocus.current = null;
        next.focus();
      }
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
              enabled={!voiceBusy}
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
      const own = line.product !== null || line.missingProduct !== null;
      const action = await runner.choose(
        line.name,
        "Отмена",
        "Убрать из записи",
        "Изменить вес",
        ...(line.choices.length > 0 ? [catalogText.chooseTitle] : []),
        ...(own ? ["Указать свои КБЖУ"] : []),
      );
      if (action === "Изменить вес") {
        setEditingWeight(line);
      } else if (action === catalogText.chooseTitle) {
        // a dish of several ingredients first names the one to change
        const choice =
          line.choices.length === 1
            ? line.choices[0]
            : await chooseIngredient(line.choices);
        if (choice !== undefined) setChoosing({ dishIndex: line.dishIndex, choice });
      } else if (action === "Указать свои КБЖУ") {
        const ingredient = line.missingProduct ?? line.product?.name ?? null;
        setProductRequest({
          name: ingredient ?? line.name,
          initial: line.product,
          dishIndex: ingredient === null ? null : line.dishIndex,
        });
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

  const chooseIngredient = async (choices: readonly captureText.ProductChoice[]) => {
    const answer = await runner.chooseFrom(
      "Какой продукт заменить?",
      "Отмена",
      choices.map((choice, index) => ({ text: choice.productName, role: "default", key: String(index) })),
    );
    return answer === null ? undefined : choices[Number(answer)];
  };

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
          canEnterNutrition
          enabled={!voiceBusy}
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

      {session !== null && captureText.isDish(session) && (
        <SessionPreview
          ref={statusCard}
          session={session}
          enabled={!voiceBusy}
          onAddProduct={name => {
            setProductRequest({ name, initial: null, dishIndex: null });
          }}
          onRefresh={() =>
            runner.run(async () => {
              await capture.refresh();
              pendingFocus.current = "review";
            })
          }
          onAnswer={() => editor.current?.focus()}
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
              <ActionButton text="Восстановить текст" testId="input-draft-restore" enabled={!voiceBusy} onClick={restore} />
            </>
          ) : (
            <ActionButton
              text="Повторить чтение"
              secondary
              testId="input-draft-reload"
              enabled={!voiceBusy}
              onClick={() => {
                capture.reloadDraft();
                if (!capture.blocked) pendingFocus.current = "editor";
              }}
            />
          )}
          <GhostButton text="Удалить сохранённый текст" danger testId="input-draft-discard" enabled={!voiceBusy} onClick={discard} />
        </Card>
      ) : (
        <>
          {session === null && (
            <>
              <Segmented
                label="Что записать"
                options={purposes}
                enabled={!voiceBusy}
                selected={capture.purpose === "CreateDish" ? 1 : 0}
                onSelect={index => {
                  capture.setPurpose(index === 1 ? "CreateDish" : "Diary");
                }}
              />
              <Caption testId="input-context">{captureText.context(capture.purpose, capture.date, now)}</Caption>
            </>
          )}

          {capabilities.data?.supportsFreeText === false && (
            <Notice icon="key" testId="input-ai-notice">
              {captureText.noRecognition}
            </Notice>
          )}

          {/* a correction of a ready calculation is a short remark, not a new description */}
          {/* without recognition a description cannot be sent, so only the manual ways below are offered */}
          {/* typed or saved text stays visible and can be cleared even when it cannot be sent */}
          {(session !== null || capture.text !== "" || (!capabilities.isPending && capabilities.data?.supportsFreeText !== false)) && (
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
              {/* without a speech service on the server the chip would only lead to an error */}
              {capabilities.data?.supportsSpeechTranscription === true && (
                <VoiceInput voice={voice} onBeforeStart={() => { capture.open(date); }} />
              )}
              <Caption className="nf-composer__status" tone={capture.saveFailed ? "danger" : undefined} testId="input-save-status">
                {capture.saveStatus}
              </Caption>
              {capture.saveFailed && (
                <GhostButton
                  text="Повторить сохранение"
                  className="nf-composer__retry"
                  testId="input-draft-retry"
                  enabled={!voiceBusy}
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
                enabled={!voiceBusy}
                testId="input-submit"
                onClick={submit}
              />
            )}
          </div>
          )}

          {session === null ? (
            // the manual ways need no recognition: a catalog product, a saved dish or a dish built from products
            <>
              <SectionHeader title={capabilities.data?.supportsFreeText === false ? "Записать без описания" : "Или без описания"} />
              <RowList testId="input-alternatives">
                {capture.purpose === "CreateDish" ? (
                  <Row
                    title="Собрать из продуктов"
                    subtitle="Ингредиенты из каталога и готовый вес"
                    icon="dishes"
                    description="Собрать из продуктов, ингредиенты из каталога и готовый вес"
                    testId="input-manual-dish"
                    enabled={!voiceBusy}
                    onClick={() => {
                      setBuildingDish(true);
                    }}
                  />
                ) : (
                  <>
                <Row
                  title="Продукт из каталога"
                  subtitle="Найти и указать вес порции"
                  icon="products"
                  description="Продукт из каталога, найти и указать вес порции"
                  testId="input-manual-product"
                  enabled={!voiceBusy}
                  onClick={onOpenProducts}
                />
                <Row
                  title="Сохранённое блюдо"
                  subtitle="Порция сохранённого блюда"
                  icon="dishes"
                  description="Сохранённое блюдо, порция сохранённого блюда"
                  testId="input-saved-dishes"
                  enabled={!voiceBusy}
                  onClick={onOpenDishes}
                />
                  </>
                )}
              </RowList>
            </>
          ) : (
            <GhostButton text="Начать запись заново" danger enabled={!voiceBusy} className="nf-capture-restart" testId="draft-restart" onClick={restart} />
          )}
        </>
      )}

      {productRequest !== null && (
        <ProductForm
          initialName={productRequest.name}
          exactName
          initial={productRequest.initial}
          onSaved={async product => {
            pendingFocus.current = "review";
            // a product chosen for the name before outranks a newly added one, so the own values are chosen explicitly;
            // otherwise the calculation finds the new product by its name on the next read
            const dishIndex = productRequest.dishIndex;
            if (dishIndex !== null && product.id !== null && product.id !== undefined) {
              await capture.chooseProduct(dishIndex, product.id);
            } else {
              await capture.refresh();
            }
          }}
          onClose={() => {
            setProductRequest(null);
          }}
        />
      )}

      {buildingDish && (
        <DishBuilderForm
          capture={capture}
          date={date}
          onStarted={() => {
            pendingFocus.current = "review";
          }}
          onClose={() => {
            setBuildingDish(false);
          }}
        />
      )}

      {choosing !== null && (
        <ChooseProductForm
          capture={capture}
          dishIndex={choosing.dishIndex}
          choice={choosing.choice}
          onChanged={() => {
            // the line that opened the form may be gone with the change
            pendingFocus.current = capture.session === null ? "editor" : "review";
          }}
          onClose={() => {
            setChoosing(null);
          }}
        />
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
