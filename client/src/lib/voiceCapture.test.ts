import { describe, expect, test } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import type { SpeechCapture, SpeechCaptureOptions, SpeechPhase } from "../platform/speechCapture";
import { CaptureState, type CaptureStore, type InputDraft, type MealApi } from "./captureState";
import * as captureText from "./captureText";
import { VoiceCapture, type VoiceClock } from "./voiceCapture";
import * as voiceText from "./voiceText";

const audio = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/webm" });

// the microphone module of the test: the test says when the recording begins, ends or fails
class FakeSpeech implements SpeechCapture {
  phase: SpeechPhase = "idle";
  starts = 0;
  stops = 0;
  cancels = 0;
  disposed = false;
  signal: AbortSignal | null = null;

  constructor(private readonly options: SpeechCaptureOptions) {}

  start = () => {
    this.starts++;
    this.set("requesting");
    return Promise.resolve();
  };

  stop = () => {
    this.stops++;
  };

  cancel = () => {
    this.cancels++;
    this.set("idle");
  };

  dispose = () => {
    this.disposed = true;
  };

  begin(): void {
    this.set("recording");
  }

  fail(message: string): void {
    this.set("idle");
    this.options.onError?.(message);
  }

  // the recording ended, by stop() or by the limit; resolves when its text or error has arrived
  async finish(recorded: Blob = audio): Promise<void> {
    this.set("transcribing");
    const controller = new AbortController();
    this.signal = controller.signal;
    try {
      const text = (await this.options.transcribe(recorded, controller.signal)).trim();
      if (this.phase !== "transcribing") return;
      this.set("idle");
      if (text === "") this.options.onError?.("Речь не распознана. Попробуйте говорить ближе к микрофону.");
      else this.options.onTranscript?.(text);
    } catch (error) {
      if (this.phase !== "transcribing") return;
      this.set("idle");
      this.options.onError?.(error instanceof Error ? error.message : "");
    }
  }

  private set(phase: SpeechPhase): void {
    this.phase = phase;
    this.options.onStateChange?.(phase);
  }
}

class FakeClock implements VoiceClock {
  time = 0;
  private tick: (() => void) | null = null;
  now = () => this.time;
  every = (_milliseconds: number, tick: () => void) => {
    this.tick = tick;
    return () => {
      this.tick = null;
    };
  };

  advance(seconds: number): void {
    this.time += seconds * 1000;
    this.tick?.();
  }
}

class MemoryStore implements CaptureStore {
  draft: string | null = null;
  readSessionId = () => null;
  writeSessionId = () => undefined;
  readDraft = (): InputDraft | null => (this.draft === null ? null : (JSON.parse(this.draft) as InputDraft));
  writeDraft = (draft: InputDraft | null) => {
    this.draft = draft === null ? null : JSON.stringify(draft);
  };
}

const noMeals = {
  find: () => Promise.resolve(null),
} as unknown as MealApi;

function problem(status: number, code: string): ApiException {
  return new ApiException(status, code, null, null, {}, null);
}

async function setUp() {
  const store = new MemoryStore();
  const capture = new CaptureState(noMeals, store, () => "2026-11-11");
  await capture.load();
  const server = { requests: [] as Blob[], failure: null as Error | null, text: "гречка 150 г", answered: Promise.resolve() };
  const clock = new FakeClock();
  let speech: FakeSpeech | null = null;
  const voice = new VoiceCapture(
    capture,
    recorded => {
      server.requests.push(recorded);
      const failure = server.failure;
      return failure === null ? Promise.resolve(server.text) : Promise.reject(failure);
    },
    options => (speech = new FakeSpeech(options)),
    clock,
  );
  const microphone = (): FakeSpeech => {
    if (speech === null) throw new Error("The recording has not started.");
    return speech;
  };
  return { capture, store, voice, server, clock, microphone };
}

describe("VoiceCapture", () => {
  test("a recording becomes text in the field that can be edited", async () => {
    const { capture, voice, microphone, clock } = await setUp();

    await voice.start();
    microphone().begin();
    expect(voice.phase).toBe("recording");
    expect(voiceText.chip(voice.phase, voice.elapsedSeconds)).toBe("Стоп · 0:00");
    expect(voiceText.chipDescription(voice.phase)).toBe("Стоп, идёт запись");
    clock.advance(12);
    expect(voiceText.chip(voice.phase, voice.elapsedSeconds)).toBe("Стоп · 0:12");

    voice.stop();
    await microphone().finish();

    expect(microphone().stops).toBe(1);
    expect(voice.phase).toBe("idle");
    expect(capture.text).toBe("гречка 150 г");
    expect(voice.recognised).toBe(true);
    expect(voice.stoppedByItself).toBe(false);
    expect(voiceText.chip(voice.phase, voice.elapsedSeconds)).toBe("Голос");
  });

  test("words typed during the recording and its recognition stay before the recognised ones", async () => {
    const { capture, store, voice, microphone } = await setUp();
    capture.setText("набрано руками");

    await voice.start();
    microphone().begin();
    capture.setText("набрано руками, и ещё");
    voice.stop();
    const recognising = microphone().finish();
    capture.setText("набрано руками, и ещё во время распознавания");
    await recognising;

    expect(capture.text).toBe("набрано руками, и ещё во время распознавания\nгречка 150 г");
    expect(store.readDraft()?.text).toBe(capture.text);
  });

  test("a recording ended by the limit is recognised and says it stopped by itself", async () => {
    const { capture, voice, microphone, clock } = await setUp();

    await voice.start();
    microphone().begin();
    clock.advance(200);
    // no stop(): the module stopped it at the limit
    await microphone().finish();

    expect(voice.stoppedByItself).toBe(true);
    expect(voice.elapsedSeconds).toBe(voiceText.maximumSeconds);
    expect(voiceText.stoppedByItself(voice.elapsedSeconds)).toBe("Достигнут максимум 110 с. Проверьте, всё ли вошло.");
    expect(capture.text).toBe("гречка 150 г");
  });

  test.each([
    [110, "Достигнут максимум 110 с. Проверьте, всё ли вошло."],
    [109, "Достигнут максимум 110 с. Проверьте, всё ли вошло."],
    [37, "Запись прервалась на 37 с. Проверьте, всё ли вошло."],
  ])("a recording that stopped by itself at %i s says why", (seconds, text) => {
    expect(voiceText.stoppedByItself(seconds)).toBe(text);
  });

  test("the last ten seconds are announced as near the limit", () => {
    expect(voiceText.limitIsNear("recording", 99)).toBe(false);
    expect(voiceText.limitIsNear("recording", 100)).toBe(true);
    expect(voiceText.limitIsNear("transcribing", 105)).toBe(false);
  });

  test("typed text is not called recognised", async () => {
    const { capture, voice, microphone } = await setUp();
    capture.setText("набрано руками");
    expect(voice.recognised).toBe(false);

    await voice.start();
    microphone().begin();
    voice.stop();
    await microphone().finish();

    expect(voice.recognised).toBe(true);
  });

  test("a denied microphone is shown and keeps the text", async () => {
    const { capture, voice, microphone } = await setUp();
    capture.setText("уже введено");

    await voice.start();
    microphone().fail("Нет доступа к микрофону. Разрешите его в настройках браузера или введите текст.");

    expect(voice.phase).toBe("idle");
    expect(voice.error).toMatch(/^Нет доступа к микрофону/);
    expect(voice.canRetry).toBe(false);
    expect(capture.text).toBe("уже введено");
  });

  test("a failed request keeps the audio and the text for a retry", async () => {
    const { capture, voice, microphone, server } = await setUp();
    capture.setText("уже введено");
    server.failure = new NetworkError();
    await voice.start();
    microphone().begin();
    voice.stop();
    await microphone().finish();

    expect(voice.error).toBe("Нет подключения к интернету. Проверьте подключение и повторите или введите текст.");
    expect(voice.canRetry).toBe(true);
    expect(capture.text).toBe("уже введено");

    server.failure = null;
    await voice.retry();

    expect(voice.error).toBeNull();
    expect(voice.canRetry).toBe(false);
    expect(capture.text).toBe("уже введено\nгречка 150 г");
    expect(server.requests).toEqual([audio, audio]);
    expect(microphone().starts).toBe(1);
  });

  test("a retry that fails again stays available", async () => {
    const { voice, microphone, server } = await setUp();
    server.failure = problem(502, "external_service_failed");
    await voice.start();
    microphone().begin();
    await microphone().finish();

    await voice.retry();

    expect(voice.error).toBe("Сервис распознавания сейчас не отвечает. Повторите позже или введите текст.");
    expect(voice.canRetry).toBe(true);
    expect(voice.phase).toBe("idle");
  });

  test("a busy recognition service says how long to wait", async () => {
    const { voice, microphone, server } = await setUp();
    server.failure = new ApiException(503, "ai_rate_limited", null, null, {}, 9);
    await voice.start();
    microphone().begin();
    await microphone().finish();

    expect(voice.error).toBe("Сервис распознавания занят. Повторите через 9 с.");
    expect(voice.canRetry).toBe(true);
  });

  test.each([
    [problem(400, "validation_failed"), voiceText.wrongFormat],
    [problem(503, "service_unavailable"), voiceText.unavailable],
    [problem(422, "unprocessable"), voiceText.notRecognised],
  ])("audio the same request cannot help with offers no retry", async (failure, message) => {
    const { voice, microphone, server } = await setUp();
    server.failure = failure;
    await voice.start();
    microphone().begin();
    await microphone().finish();

    expect(voice.error).toBe(message);
    expect(voice.canRetry).toBe(false);
  });

  test("words over the limit are not cut and are placed after the text is shortened, without another request", async () => {
    const { capture, voice, microphone, server } = await setUp();
    const typed = "а".repeat(captureText.maximumLength);
    capture.setText(typed);
    await voice.start();
    microphone().begin();
    await microphone().finish();

    expect(voice.error).toMatch(/^Общий лимит описания/);
    expect(capture.text).toBe(typed);
    expect(voice.canRetry).toBe(true);

    capture.setText("короче");
    await voice.retry();

    expect(capture.text).toBe("короче\nгречка 150 г");
    expect(voice.recognised).toBe(true);
    expect(server.requests).toHaveLength(1);
  });

  test("words that arrive while saved text of another record waits stay with the recording", async () => {
    const { capture, store, voice, microphone } = await setUp();
    await voice.start();
    microphone().begin();
    voice.stop();
    // another tab left text of another record, and the input was read again
    store.draft = JSON.stringify({ text: "старый текст", mealDate: "2026-11-10", purpose: "Diary", sessionId: "gone" } satisfies InputDraft);
    capture.reloadDraft();
    await microphone().finish();

    expect(voice.error).toBe(captureText.blocked);
    expect(voice.canRetry).toBe(true);

    capture.discardDraft();
    await voice.retry();
    expect(capture.text).toBe("гречка 150 г");
  });

  test("leaving the screen drops a recording with the microphone", async () => {
    const { capture, voice, microphone } = await setUp();
    await voice.start();
    microphone().begin();

    voice.leave();

    expect(microphone().cancels).toBe(1);
    expect(voice.phase).toBe("idle");
    expect(capture.text).toBe("");
  });

  test("leaving the screen while a recording is recognised still brings its words to the field", async () => {
    const { capture, voice, microphone } = await setUp();
    await voice.start();
    microphone().begin();
    voice.stop();
    const recognising = microphone().finish();

    voice.leave();
    await recognising;

    expect(microphone().cancels).toBe(0);
    expect(capture.text).toBe("гречка 150 г");
  });

  test("opening an empty editor on a different day does not move a pending recording", async () => {
    const { capture, voice, microphone, store } = await setUp();
    capture.open("2026-11-10");
    await voice.start();
    microphone().begin();
    voice.stop();
    const pending = microphone().finish();
    voice.leave();
    capture.open("2026-11-11");
    await pending;

    expect(store.readDraft()).toMatchObject({ mealDate: "2026-11-10", text: "гречка 150 г" });
  });

  test("a late transcript cannot change a different draft and can be recovered without a second request", async () => {
    const { capture, voice, microphone, server } = await setUp();
    await voice.start();
    microphone().begin();
    voice.stop();
    const pending = microphone().finish();
    capture.setPurpose("CreateDish");
    capture.setText("Салат");
    await pending;
    expect(capture.text).toBe("Салат");
    expect(voice.canRetry).toBe(true);

    capture.setText("");
    capture.setPurpose("Diary");
    await voice.retry();
    expect(capture.text).toBe("гречка 150 г");
    expect(server.requests).toHaveLength(1);
  });

  test("a new recording starts clean", async () => {
    const { voice, microphone, server } = await setUp();
    server.failure = problem(502, "external_service_failed");
    await voice.start();
    microphone().begin();
    await microphone().finish();
    expect(voice.canRetry).toBe(true);

    await voice.start();

    expect(voice.error).toBeNull();
    expect(voice.canRetry).toBe(false);
    expect(voice.phase).toBe("requesting");
  });
});
