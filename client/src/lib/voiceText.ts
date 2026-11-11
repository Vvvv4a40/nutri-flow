import { ApiException } from "../api/errors";
import type { SpeechPhase } from "../platform/speechCapture";
import { maximumRecordingMilliseconds } from "../platform/speechCapture";
import { mediaFailure, type MediaFailure } from "./captureText";

// texts of the voice input on the food screen (VoiceText of the blazor client)
export const maximumSeconds = maximumRecordingMilliseconds / 1000;
export const notRecognised = "Речь не распознана. Попробуйте говорить ближе к микрофону или введите текст.";
export const wrongFormat = "Браузер записал звук в формате, который сервис распознавания не принимает. Введите текст.";
export const unavailable = "Распознавание речи сейчас недоступно. Введите текст.";
export const startFailed = "Не удалось начать запись. Обновите страницу или введите текст.";

// the field stays available, so the way without recognition is typing the text
export function failure(error: unknown): MediaFailure {
  // the server heard no speech in the recording: the same audio would give the same answer
  if (error instanceof ApiException && error.code === "unprocessable") return { message: notRecognised, canRetry: false };
  return mediaFailure(error, "введите текст", wrongFormat, unavailable);
}

export function chip(phase: SpeechPhase, elapsedSeconds: number): string {
  switch (phase) {
    case "requesting":
      return "Микрофон…";
    case "recording":
      return `Стоп · ${String(Math.floor(elapsedSeconds / 60))}:${String(elapsedSeconds % 60).padStart(2, "0")}`;
    case "transcribing":
      return "Распознаю…";
    default:
      return "Голос";
  }
}

// starts with the visible words, so voice control finds the button by what it shows
export function chipDescription(phase: SpeechPhase): string {
  switch (phase) {
    case "requesting":
      return "Микрофон, жду доступ";
    case "recording":
      return "Стоп, идёт запись";
    case "transcribing":
      return "Распознаю запись";
    default:
      return "Голос";
  }
}

// the last seconds before the recording stops in the middle of a sentence
export function limitIsNear(phase: SpeechPhase, elapsedSeconds: number): boolean {
  return phase === "recording" && elapsedSeconds >= maximumSeconds - 10;
}

// the limit is the usual reason, but the browser may also end a recording, for example when a call comes in
export function stoppedByItself(seconds: number): string {
  return seconds >= maximumSeconds - 1
    ? `Достигнут максимум ${String(maximumSeconds)} с. Проверьте, всё ли вошло.`
    : `Запись прервалась на ${String(seconds)} с. Проверьте, всё ли вошло.`;
}
