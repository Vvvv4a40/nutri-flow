// recording from the microphone for the voice input (speech-capture.mjs of the old web client): one recording at a time,
// its size and duration limits, the errors of the microphone. the audio goes to transcribe, its text to onTranscript

export type SpeechPhase = "idle" | "requesting" | "recording" | "transcribing";

export const maximumAudioBytes = 8 * 1024 * 1024;
export const maximumTranscriptLength = 4000;
// the limit of the android app
export const maximumRecordingMilliseconds = 110_000;

export type SpeechMessages = { unsupported: string; microphoneDenied: string };

export const defaultSpeechMessages: SpeechMessages = {
  unsupported: "Этот браузер не записывает звук. Введите текст.",
  microphoneDenied: "Нет доступа к микрофону. Разрешите его в настройках браузера или введите текст.",
};

type RecorderEvent = { data?: Blob | null };

// the part of MediaRecorder this module uses, so tests can give their own
export type SpeechRecorder = {
  readonly mimeType: string;
  readonly state: string;
  ondataavailable: ((event: RecorderEvent) => void) | null;
  onerror: (() => void) | null;
  onstop: (() => void) | null;
  start: (timeslice: number) => void;
  stop: () => void;
};

export type SpeechRecorderType = {
  isTypeSupported?: (type: string) => boolean;
  new (stream: MediaStream, options: { mimeType: string }): SpeechRecorder;
};

export type SpeechCaptureOptions = {
  // throws an error whose message the user sees; the signal aborts when the capture is cancelled
  transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>;
  onTranscript?: (text: string) => void;
  onStateChange?: (phase: SpeechPhase) => void;
  onError?: (message: string) => void;
  maximumDurationInMilliseconds?: number;
  messages?: Partial<SpeechMessages>;
  getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  Recorder?: SpeechRecorderType | undefined;
  setTimeout?: (callback: () => void, milliseconds: number) => unknown;
  clearTimeout?: (id: unknown) => void;
};

export type SpeechCapture = {
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
  dispose: () => void;
  readonly phase: SpeechPhase;
};

const mediaTypes = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm", "audio/ogg"];

// safari records only mp4, chrome and firefox webm or ogg
export function getRecordingMimeType(Recorder: SpeechRecorderType | undefined): string | null {
  if (typeof Recorder?.isTypeSupported !== "function") return null;
  const isSupported = Recorder.isTypeSupported.bind(Recorder);
  return mediaTypes.find(mediaType => isSupported(mediaType)) ?? null;
}

type Operation = {
  number: number;
  stream: MediaStream | null;
  recorder: SpeechRecorder | null;
  controller: AbortController | null;
  chunks: Blob[];
  sizeInBytes: number;
  timeoutId: unknown;
  mediaType: string | null;
};

export function createSpeechCapture({
  transcribe,
  onTranscript,
  onStateChange,
  onError,
  maximumDurationInMilliseconds = maximumRecordingMilliseconds,
  messages = {},
  getUserMedia = constraints => globalThis.navigator.mediaDevices.getUserMedia(constraints),
  Recorder = globalThis.MediaRecorder as SpeechRecorderType | undefined,
  setTimeout: scheduleTimeout = (callback, milliseconds) => globalThis.setTimeout(callback, milliseconds),
  clearTimeout: cancelTimeout = id => {
    globalThis.clearTimeout(id as ReturnType<typeof globalThis.setTimeout>);
  },
}: SpeechCaptureOptions): SpeechCapture {
  let phase: SpeechPhase = "idle";
  let activeOperation: Operation | null = null;
  let disposed = false;
  let operationNumber = 0;
  const texts = { ...defaultSpeechMessages, ...messages };

  function setPhase(value: SpeechPhase): void {
    if (phase === value) return;
    phase = value;
    if (!disposed) onStateChange?.(value);
  }

  // the phase can change inside a callback, so it is read again instead of being narrowed once
  function currentPhase(): SpeechPhase {
    return phase;
  }

  function isActive(operation: Operation): boolean {
    return !disposed && activeOperation === operation;
  }

  function releaseMicrophone(operation: Operation): void {
    if (operation.timeoutId !== null) {
      cancelTimeout(operation.timeoutId);
      operation.timeoutId = null;
    }

    operation.stream?.getTracks().forEach(track => {
      track.stop();
    });
    operation.stream = null;
  }

  function cleanUp(operation: Operation, abortRequest: boolean): void {
    releaseMicrophone(operation);
    if (abortRequest) operation.controller?.abort();

    const recorder = operation.recorder;
    if (recorder !== null) {
      recorder.ondataavailable = null;
      recorder.onerror = null;
      recorder.onstop = null;
      if (recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // the recorder is gone with its stream
        }
      }
    }

    operation.chunks.length = 0;
  }

  function fail(operation: Operation, message: string): void {
    if (!isActive(operation)) return;
    activeOperation = null;
    cleanUp(operation, true);
    setPhase("idle");
    if (!disposed && operation.number === operationNumber) onError?.(message);
  }

  function microphoneErrorMessage(error: unknown): string {
    const name = error instanceof Error || error instanceof DOMException ? error.name : null;
    switch (name) {
      case "NotAllowedError":
      case "SecurityError":
        return texts.microphoneDenied;
      case "NotFoundError":
        return "Микрофон не найден. Подключите его и попробуйте снова.";
      case "NotReadableError":
        return "Не удалось включить микрофон. Возможно, его использует другое приложение.";
      default:
        return "Не удалось начать запись. Проверьте микрофон и попробуйте снова.";
    }
  }

  async function finishRecording(operation: Operation): Promise<void> {
    if (!isActive(operation) || operation.recorder === null) return;
    releaseMicrophone(operation);

    const audio = new Blob(operation.chunks, { type: operation.recorder.mimeType || (operation.mediaType ?? "") });
    operation.chunks.length = 0;
    if (audio.size === 0) {
      fail(operation, "Запись оказалась пустой. Попробуйте записать сообщение ещё раз.");
      return;
    }
    if (audio.size > maximumAudioBytes) {
      fail(operation, "Запись превышает 8 МБ. Запишите более короткое сообщение.");
      return;
    }

    const controller = new AbortController();
    operation.controller = controller;
    setPhase("transcribing");
    if (!isActive(operation)) return;

    try {
      const result = await transcribe(audio, controller.signal);
      if (!isActive(operation)) return;
      // the answer comes over the network, its shape is not guaranteed by the type
      const transcript = typeof result === "string" ? result.trim() : "";
      if (transcript === "") {
        fail(operation, "Речь не распознана. Попробуйте говорить ближе к микрофону.");
        return;
      }
      if (transcript.length > maximumTranscriptLength) {
        fail(operation, "Расшифровка слишком длинная. Запишите более короткое сообщение.");
        return;
      }

      activeOperation = null;
      cleanUp(operation, false);
      setPhase("idle");
      if (!disposed && operation.number === operationNumber) onTranscript?.(transcript);
    } catch (error) {
      fail(operation, error instanceof Error && error.message !== "" ? error.message : "Не удалось распознать речь. Попробуйте ещё раз.");
    }
  }

  async function start(): Promise<void> {
    if (disposed || phase !== "idle") return;
    const operation: Operation = {
      number: ++operationNumber,
      stream: null,
      recorder: null,
      controller: null,
      chunks: [],
      sizeInBytes: 0,
      timeoutId: null,
      mediaType: null,
    };
    activeOperation = operation;

    try {
      operation.mediaType = getRecordingMimeType(Recorder);
      if (operation.mediaType === null || Recorder === undefined) {
        fail(operation, texts.unsupported);
        return;
      }

      setPhase("requesting");
      if (!isActive(operation)) return;
      const stream = await getUserMedia({ audio: true });
      if (!isActive(operation)) {
        stream.getTracks().forEach(track => {
          track.stop();
        });
        return;
      }

      operation.stream = stream;
      const recorder = new Recorder(stream, { mimeType: operation.mediaType });
      operation.recorder = recorder;
      recorder.ondataavailable = event => {
        const data = event.data;
        if (!isActive(operation) || !data?.size) return;
        operation.sizeInBytes += data.size;
        if (operation.sizeInBytes > maximumAudioBytes) {
          fail(operation, "Запись превышает 8 МБ. Запишите более короткое сообщение.");
          return;
        }
        operation.chunks.push(data);
      };
      recorder.onerror = () => {
        fail(operation, "Запись прервалась. Проверьте микрофон и попробуйте снова.");
      };
      recorder.onstop = () => {
        void finishRecording(operation);
      };
      recorder.start(1000);
      setPhase("recording");
      if (!isActive(operation)) return;
      operation.timeoutId = scheduleTimeout(() => {
        if (isActive(operation)) stop();
      }, maximumDurationInMilliseconds);
    } catch (error) {
      fail(operation, microphoneErrorMessage(error));
    }
  }

  function stop(): void {
    const operation = activeOperation;
    if (operation?.recorder == null || currentPhase() !== "recording" || operation.recorder.state === "inactive") return;
    try {
      operation.recorder.stop();
    } catch {
      fail(operation, "Не удалось завершить запись. Попробуйте ещё раз.");
    }
  }

  function cancel(): void {
    operationNumber++;
    const operation = activeOperation;
    activeOperation = null;
    if (operation !== null) cleanUp(operation, true);
    setPhase("idle");
  }

  function dispose(): void {
    disposed = true;
    cancel();
  }

  return {
    start,
    stop,
    cancel,
    dispose,
    get phase() {
      return phase;
    },
  };
}
