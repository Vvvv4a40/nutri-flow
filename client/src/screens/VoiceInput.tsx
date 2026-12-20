import { useEffect, useRef } from "react";
import { AppIcon } from "../components/AppIcon";
import { GhostButton, Pressable } from "../components/Buttons";
import { Notice } from "../components/Containers";
import { Caption, Spinner } from "../components/Text";
import type { VoiceCapture } from "../lib/voiceCapture";
import * as voiceText from "../lib/voiceText";
import { useEmitter, useRunner } from "../ui/uiContext";

// speech goes straight into the field of the food input, the words are there to check before sending
// (VoiceInput of the blazor client). it lives in the tools row under the field
export function VoiceInput({ voice, compact = false, onBeforeStart }: { voice: VoiceCapture; compact?: boolean; onBeforeStart?: () => void }) {
  const runner = useRunner();
  useEmitter(voice);
  const last = useRef({ phase: voice.phase, recognised: voice.recognised, warned: false });

  // the microphone is released when the screen goes; words being recognised still reach the text
  useEffect(
    () => () => {
      voice.leave();
    },
    [voice],
  );

  useEffect(() => {
    const seen = last.current;
    if (voice.phase !== seen.phase) {
      seen.phase = voice.phase;
      // the recording itself starts silently: a screen reader talking over it would end up in the text
      const announcement =
        voice.phase === "requesting"
          ? "Начинаю запись"
          : voice.phase === "transcribing"
            ? voice.stoppedByItself
              ? "Запись остановилась. Распознаю запись"
              : "Распознаю запись"
            : null;
      if (announcement !== null) runner.announce(announcement);
      seen.warned = seen.warned && voice.phase === "recording";
    }

    // the status changes every second while recording, a screen reader only hears that the limit is near
    if (voiceText.limitIsNear(voice.phase, voice.elapsedSeconds) && !seen.warned) {
      seen.warned = true;
      runner.announce("Осталось 10 секунд");
    }

    if (voice.recognised && !seen.recognised) runner.announce("Текст добавлен в описание");
    seen.recognised = voice.recognised;
  });

  const recording = voice.phase === "recording";
  return (
    <>
      <Pressable
        className={`nf-voice-chip${recording ? " nf-voice-chip--recording" : ""}${compact ? " nf-voice-chip--compact" : ""}`}
        description={voiceText.chipDescription(voice.phase)}
        hint="Распознанный текст появится в этом поле"
        testId="input-voice"
        onClick={() => {
          if (voice.phase === "idle") {
            onBeforeStart?.();
            return voice.start();
          }
          if (recording) voice.stop();
          return undefined;
        }}
      >
        {voice.phase === "transcribing" ? <Spinner /> : <AppIcon kind={compact && recording ? "stop" : "microphone"} size={20} />}
        <span data-testid="voice-status">{voiceText.chip(voice.phase, voice.elapsedSeconds)}</span>
      </Pressable>
      {compact && voice.phase !== "idle" && (
        <p className="nf-caption nf-voice-note nf-voice-note--compact" aria-hidden="true">
          {voiceText.chip(voice.phase, voice.elapsedSeconds)}
        </p>
      )}
      {voice.error !== null ? (
        <div className="nf-voice-note" role="alert">
          <Notice
            tone="danger"
            testId="voice-error"
            action={voice.canRetry ? <GhostButton text="Повторить распознавание" testId="voice-retry" onClick={() => voice.retry()} /> : undefined}
          >
            {voice.error}
          </Notice>
        </div>
      ) : (
        voice.recognised &&
        voice.stoppedByItself && (
          <div className="nf-voice-note" role="status">
            <Caption testId="voice-stopped">{voiceText.stoppedByItself(voice.elapsedSeconds)}</Caption>
          </div>
        )
      )}
    </>
  );
}
