import { useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { capabilitiesQuery } from "../api/queries";
import { IconButton } from "../components/Buttons";
import type { CaptureState } from "../lib/captureState";
import * as captureText from "../lib/captureText";
import * as diaryText from "../lib/diaryText";
import type { VoiceCapture } from "../lib/voiceCapture";
import { useEmitter, useRunner } from "../ui/uiContext";
import { VoiceInput } from "./VoiceInput";

export type DiaryQuickAction = "barcode" | "label" | "dishes";

export function DiaryComposer({ date, capture, voice, onOpenInput, onReview, onQuickAction }: {
  date: string;
  capture: CaptureState;
  voice: VoiceCapture;
  onOpenInput: () => void;
  onReview: () => void;
  onQuickAction: (action: DiaryQuickAction) => void;
}) {
  useEmitter(capture);
  useEmitter(voice);
  const runner = useRunner();
  const capabilities = useQuery(capabilitiesQuery);
  const draftDateId = useId();
  const ongoing = capture.session !== null || capture.blocked || (capture.purpose === "CreateDish" && capture.text.trim() !== "");
  const canDescribe = capture.loaded && !ongoing && capabilities.data?.supportsFreeText === true;
  const recording = voice.phase !== "idle";
  const draftDate = canDescribe && capture.date !== date && (recording || capture.text.trim() !== "")
    ? diaryText.draftDateLabel(capture.date, date)
    : null;
  const beginDescription = () => {
    capture.open(date);
    if (capture.text.trim() === "") capture.setPurpose("Diary");
  };

  const submit = () => {
    if (!canDescribe || recording || capture.text.trim() === "") return;
    void runner.run(async () => {
      await capture.submit(text => { runner.showProgress("capture-submit", text); });
      onReview();
    });
  };

  return (
    <form
      className="nf-diary-composer"
      data-testid="diary-composer"
      onSubmit={event => {
        event.preventDefault();
        submit();
      }}
    >
      {canDescribe ? (
        <div className="nf-diary-composer__editor">
          <textarea
            rows={1}
            maxLength={captureText.maximumLength}
            aria-label={diaryText.composerPrompt}
            aria-describedby={draftDate === null ? undefined : draftDateId}
            placeholder={diaryText.composerPrompt}
            data-testid="diary-description"
            value={capture.text}
            onChange={event => {
              if (!recording) beginDescription();
              capture.setText(event.currentTarget.value);
            }}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
              event.preventDefault();
              submit();
            }}
          />
          {capture.text.trim() !== "" && (
            <button type="submit" className="nf-diary-composer__send" aria-label={diaryText.composerActions.submit} data-testid="diary-submit" disabled={recording}>
              <span aria-hidden="true">↑</span>
            </button>
          )}
        </div>
      ) : (
        <button type="button" className="nf-diary-composer__open" data-testid="diary-open-input" disabled={recording} onClick={onOpenInput}>
          {ongoing ? diaryText.continueCapture : "Записать еду"}
        </button>
      )}
      <IconButton icon="barcode" description={diaryText.composerActions.barcode} testId="diary-barcode" enabled={!recording} onClick={() => { onQuickAction("barcode"); }} />
      <IconButton icon="label" description={diaryText.composerActions.label} testId="diary-label" enabled={!recording} onClick={() => { onQuickAction("label"); }} />
      <IconButton icon="dishes" description={diaryText.composerActions.dishes} testId="diary-dishes" enabled={!recording} onClick={() => { onQuickAction("dishes"); }} />
      {canDescribe && capabilities.data?.supportsSpeechTranscription === true && <VoiceInput voice={voice} compact onBeforeStart={beginDescription} />}
      {draftDate !== null && (
        <p className="nf-caption nf-diary-composer__date" data-testid="diary-draft-date" id={draftDateId}>{draftDate}</p>
      )}
      {canDescribe && capture.saveFailed && (
        <button type="button" className="nf-diary-composer__retry" disabled={recording} onClick={() => {
          void runner.run(() => { capture.retrySave(); });
        }}>{captureText.saveFailed} Повторить</button>
      )}
    </form>
  );
}
