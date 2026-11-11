import { describe, expect, test } from "vitest";
import {
  createSpeechCapture,
  defaultSpeechMessages,
  getRecordingMimeType,
  maximumRecordingMilliseconds,
  type SpeechCaptureOptions,
  type SpeechPhase,
  type SpeechRecorder,
  type SpeechRecorderType,
} from "./speechCapture";

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((accept, decline) => {
    resolve = accept;
    reject = decline;
  });
  return { promise, resolve, reject };
}

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Expected a test value to exist");
  return value;
}

class FakeRecorder implements SpeechRecorder {
  readonly mimeType: string;
  state = "inactive";
  ondataavailable: SpeechRecorder["ondataavailable"] = null;
  onerror: SpeechRecorder["onerror"] = null;
  onstop: SpeechRecorder["onstop"] = null;

  constructor(readonly stream: MediaStream, settings: ConstructorParameters<SpeechRecorderType>[1]) {
    this.mimeType = settings.mimeType;
  }

  start(timeslice: number) {
    expect(timeslice).toBe(1000);
    this.state = "recording";
  }

  emit(data: Blob) {
    this.ondataavailable?.({ data });
  }

  stop() {
    this.state = "inactive";
    this.onstop?.();
  }
}

type FixtureOptions = Pick<SpeechCaptureOptions,
  "maximumDurationInMilliseconds" | "messages" | "getUserMedia" | "transcribe"
> & { supportedTypes?: string[]; startError?: Error };

function createFixture(options: Partial<FixtureOptions> = {}) {
  const states: SpeechPhase[] = [];
  const errors: string[] = [];
  const transcripts: string[] = [];
  const requests: { audio: Blob; signal: AbortSignal }[] = [];
  const timers = new Map<unknown, () => void>();
  const track = { stops: 0, stop() { this.stops++; } };
  const stream = { getTracks: () => [track] } as unknown as MediaStream;
  const recorders: FakeRecorder[] = [];

  class Recorder extends FakeRecorder {
    static isTypeSupported(type: string) {
      return (options.supportedTypes ?? ["audio/webm;codecs=opus"]).includes(type);
    }

    constructor(inputStream: MediaStream, settings: ConstructorParameters<SpeechRecorderType>[1]) {
      super(inputStream, settings);
      expect(inputStream).toBe(stream);
      recorders.push(this);
    }

    override start(timeslice: number) {
      expect(timeslice).toBe(1000);
      if (options.startError) throw options.startError;
      super.start(timeslice);
    }
  }

  const capture = createSpeechCapture({
    maximumDurationInMilliseconds: options.maximumDurationInMilliseconds,
    messages: options.messages,
    Recorder,
    getUserMedia: options.getUserMedia ?? (constraints => {
      expect(constraints).toEqual({ audio: true });
      return Promise.resolve(stream);
    }),
    transcribe: async (audio, signal) => {
      requests.push({ audio, signal });
      return options.transcribe ? options.transcribe(audio, signal) : "  Добавил 600 г говядины.  ";
    },
    onStateChange: state => states.push(state),
    onError: message => errors.push(message),
    onTranscript: text => transcripts.push(text),
    setTimeout: (callback, duration) => {
      expect(duration).toBe(options.maximumDurationInMilliseconds ?? maximumRecordingMilliseconds);
      const id = timers.size + 1;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: id => { timers.delete(id); },
  });

  return {
    capture, states, errors, transcripts, requests, timers, stream, track,
    get recorder() { return recorders.at(-1); },
    requireRecorder: () => required(recorders.at(-1)),
  };
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function blobText(blob: Blob): Promise<string> {
  // jsdom's blob has no text() method
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Expected text from the audio blob"));
    };
    reader.onerror = () => { reject(reader.error ?? new Error("Could not read the audio blob")); };
    reader.readAsText(blob);
  });
}

describe("speech capture", () => {
  test("selects the first supported format, including MP4 for Safari", () => {
    function recorderType(isTypeSupported: (type: string) => boolean): SpeechRecorderType {
      return class extends FakeRecorder {
        static isTypeSupported = isTypeSupported;
      };
    }

    expect(getRecordingMimeType(recorderType(() => true))).toBe("audio/webm;codecs=opus");
    expect(getRecordingMimeType(recorderType(type => type === "audio/mp4"))).toBe("audio/mp4");
    expect(getRecordingMimeType(recorderType(type => type === "audio/ogg"))).toBe("audio/ogg");
    expect(getRecordingMimeType(recorderType(() => false))).toBeNull();
    expect(getRecordingMimeType(undefined)).toBeNull();
  });

  test("records chunks, transcribes once, trims text and releases resources", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    expect(fixture.capture.phase).toBe("recording");
    fixture.requireRecorder().emit(new Blob(["first"]));
    fixture.requireRecorder().emit(new Blob(["second"]));
    fixture.capture.stop();
    await flushPromises();

    expect(fixture.states).toEqual(["requesting", "recording", "transcribing", "idle"]);
    expect(fixture.transcripts).toEqual(["Добавил 600 г говядины."]);
    expect(fixture.requests).toHaveLength(1);
    const request = required(fixture.requests[0]);
    expect(await blobText(request.audio)).toBe("firstsecond");
    expect(request.audio.type).toBe("audio/webm;codecs=opus");
    expect(fixture.track.stops).toBe(1);
    expect(fixture.timers.size).toBe(0);
    expect(fixture.errors).toEqual([]);
  });

  test("repeated starts and stops do not add recordings or requests", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.stop();
    fixture.capture.stop();
    await flushPromises();
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.track.stops).toBe(1);
  });

  test.each([
    ["NotAllowedError", defaultSpeechMessages.microphoneDenied],
    ["SecurityError", defaultSpeechMessages.microphoneDenied],
    ["NotFoundError", /Микрофон не найден/],
    ["NotReadableError", /Не удалось включить микрофон/],
    ["UnknownError", /Не удалось начать запись/],
  ] as const)("explains microphone %s without transcribing", async (name, expected) => {
    const fixture = createFixture({ getUserMedia: () => Promise.reject(new DOMException("Microphone failed", name)) });
    await fixture.capture.start();
    expect(fixture.capture.phase).toBe("idle");
    const error = required(fixture.errors[0]);
    if (typeof expected === "string") expect(error).toBe(expected);
    else expect(error).toMatch(expected);
    expect(fixture.requests).toHaveLength(0);
  });

  test("unsupported format does not request microphone access", async () => {
    let accesses = 0;
    const fixture = createFixture({ supportedTypes: [], getUserMedia: () => {
      accesses++;
      return Promise.reject(new Error("Unexpected microphone access"));
    } });
    await fixture.capture.start();
    expect(accesses).toBe(0);
    expect(fixture.errors[0]).toBe(defaultSpeechMessages.unsupported);
    expect(fixture.capture.phase).toBe("idle");
  });

  test("cancelling permission stops a late stream without late callbacks", async () => {
    const permission = deferred<MediaStream>();
    const fixture = createFixture({ getUserMedia: () => permission.promise });
    const start = fixture.capture.start();
    fixture.capture.cancel();
    const stateCount = fixture.states.length;
    permission.resolve(fixture.stream);
    await start;
    expect(fixture.track.stops).toBe(1);
    expect(fixture.recorder).toBeUndefined();
    expect(fixture.states).toHaveLength(stateCount);
    expect(fixture.errors).toEqual([]);
    expect(fixture.transcripts).toEqual([]);
  });

  test("cancelling permission ignores late rejection", async () => {
    const permission = deferred<MediaStream>();
    const fixture = createFixture({ getUserMedia: () => permission.promise });
    const start = fixture.capture.start();
    fixture.capture.cancel();
    permission.reject(new DOMException("Microphone denied", "NotAllowedError"));
    await start;
    expect(fixture.errors).toEqual([]);
  });

  test("cancelling recording discards audio and releases resources", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.cancel();
    await flushPromises();
    expect(fixture.track.stops).toBe(1);
    expect(fixture.timers.size).toBe(0);
    expect(fixture.requests).toHaveLength(0);
    expect(fixture.capture.phase).toBe("idle");
  });

  test.each(["resolve", "reject"] as const)("cancelling transcription aborts and ignores late %s", async settle => {
    const result = deferred<string>();
    const fixture = createFixture({ transcribe: () => result.promise });
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.stop();
    expect(fixture.capture.phase).toBe("transcribing");
    fixture.capture.cancel();
    expect(required(fixture.requests[0]).signal.aborted).toBe(true);
    if (settle === "resolve") result.resolve("late text");
    else result.reject(new Error("late error"));
    await flushPromises();
    expect(fixture.transcripts).toEqual([]);
    expect(fixture.errors).toEqual([]);
  });

  test("oversized chunks discard recording before an external request", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob([new Uint8Array(8 * 1024 * 1024)]));
    expect(fixture.capture.phase).toBe("recording");
    fixture.requireRecorder().emit(new Blob(["x"]));
    expect(fixture.capture.phase).toBe("idle");
    expect(fixture.errors[0]).toMatch(/8 МБ/);
    expect(fixture.requests).toHaveLength(0);
    expect(fixture.track.stops).toBe(1);
    expect(fixture.requireRecorder().state).toBe("inactive");
  });

  test("empty recording does not transcribe", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob([]));
    fixture.capture.stop();
    expect(fixture.errors[0]).toMatch(/пустой/);
    expect(fixture.requests).toHaveLength(0);
    expect(fixture.track.stops).toBe(1);
  });

  test("default maximum duration stops and transcribes automatically", async () => {
    expect(maximumRecordingMilliseconds).toBe(110_000);
    const fixture = createFixture();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    const timeout = required([...fixture.timers.values()][0]);
    timeout();
    await flushPromises();
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.capture.phase).toBe("idle");
    expect(fixture.track.stops).toBe(1);
    expect(fixture.timers.size).toBe(0);
  });

  test("custom maximum duration schedules the automatic stop", async () => {
    const fixture = createFixture({ maximumDurationInMilliseconds: 25_000 });
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    expect(fixture.timers.size).toBe(1);
    required([...fixture.timers.values()][0])();
    await flushPromises();
    expect(fixture.requests).toHaveLength(1);
    expect(fixture.capture.phase).toBe("idle");
  });

  test("expired timer from cancelled recording cannot stop the next one", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    const oldTimeout = required([...fixture.timers.values()][0]);
    fixture.capture.cancel();
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["new speech"]));
    oldTimeout();
    expect(fixture.capture.phase).toBe("recording");
    expect(fixture.requests).toHaveLength(0);
    fixture.capture.cancel();
  });

  test("recorder error cancels recording and releases resources", async () => {
    const fixture = createFixture();
    await fixture.capture.start();
    required(fixture.requireRecorder().onerror ?? undefined)();
    expect(fixture.errors[0]).toMatch(/Запись прервалась/);
    expect(fixture.requests).toHaveLength(0);
    expect(fixture.track.stops).toBe(1);
    expect(fixture.timers.size).toBe(0);
  });

  test("recorder startup failure releases the granted microphone", async () => {
    const fixture = createFixture({ startError: new Error("start failed") });
    await fixture.capture.start();
    expect(fixture.capture.phase).toBe("idle");
    expect(fixture.track.stops).toBe(1);
    expect(fixture.errors[0]).toMatch(/Не удалось начать запись/);
  });

  test.each([
    { name: "blank", value: "   ", expected: /Речь не распознана/ },
    { name: "too long", value: "x".repeat(4001), expected: /слишком длинная/ },
    { name: "null", value: null, expected: /Речь не распознана/ },
  ])("rejects invalid transcript: $name", async ({ value, expected }) => {
    const fixture = createFixture({
      // retain the legacy runtime check for an invalid response outside the typed contract
      transcribe: () => Promise.resolve(value as unknown as string),
    });
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.stop();
    await flushPromises();
    expect(fixture.errors[0]).toMatch(expected);
    expect(fixture.transcripts).toEqual([]);
    expect(fixture.capture.phase).toBe("idle");
  });

  test("transcription failure is shown and allows another recording", async () => {
    const fixture = createFixture({ transcribe: () => Promise.reject(new Error("Сервис временно недоступен.")) });
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.stop();
    await flushPromises();
    expect(fixture.errors[0]).toBe("Сервис временно недоступен.");
    await fixture.capture.start();
    expect(fixture.capture.phase).toBe("recording");
    fixture.capture.cancel();
  });

  test("dispose releases resources, blocks reuse and suppresses late text", async () => {
    const result = deferred<string>();
    const fixture = createFixture({ transcribe: () => result.promise });
    await fixture.capture.start();
    fixture.requireRecorder().emit(new Blob(["speech"]));
    fixture.capture.stop();
    const stateCount = fixture.states.length;
    fixture.capture.dispose();
    result.resolve("late text");
    await flushPromises();
    await fixture.capture.start();
    expect(fixture.capture.phase).toBe("idle");
    expect(fixture.states).toHaveLength(stateCount);
    expect(fixture.transcripts).toEqual([]);
    expect(required(fixture.requests[0]).signal.aborted).toBe(true);
  });

  test("own messages replace the defaults", async () => {
    const messages = { unsupported: "Не записывает.", microphoneDenied: "Нет доступа." };
    const denied = createFixture({ messages, getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) });
    await denied.capture.start();
    expect(denied.errors).toEqual(["Нет доступа."]);

    const unsupported = createFixture({ messages, supportedTypes: [] });
    await unsupported.capture.start();
    expect(unsupported.errors).toEqual(["Не записывает."]);

    const missing = createFixture({ messages, getUserMedia: () => Promise.reject(new DOMException("Missing", "NotFoundError")) });
    await missing.capture.start();
    expect(missing.errors[0]).toMatch(/Микрофон не найден/);
  });

  test("without own messages the texts are defaultSpeechMessages", async () => {
    const unsupported = createFixture({ supportedTypes: [] });
    await unsupported.capture.start();
    expect(unsupported.errors).toEqual([defaultSpeechMessages.unsupported]);

    const denied = createFixture({ getUserMedia: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) });
    await denied.capture.start();
    expect(denied.errors).toEqual([defaultSpeechMessages.microphoneDenied]);
  });
});
