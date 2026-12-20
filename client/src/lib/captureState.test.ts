import { describe, expect, test } from "vitest";
import { ApiException, NetworkError } from "../api/errors";
import type { ConfirmResult, MealSession } from "../api/meals";
import { accountStore, browserStore, CalculationChanged, CaptureState, type CaptureStore, type InputDraft, type MealApi } from "./captureState";
import * as captureText from "./captureText";

const today = "2026-11-03";

function session(id: string, messages: string[], changes: Partial<MealSession> = {}): MealSession {
  return {
    id,
    status: "ReadyForConfirmation",
    mealDate: today,
    messages,
    previewToken: `token-${id}-${String(messages.length)}`,
    canConfirm: true,
    clarificationQuestions: [],
    issues: [],
    dishes: [dish("гречка"), dish("огурец")],
    purpose: "Diary",
    ...changes,
  };
}

function dish(name: string): MealSession["dishes"][number] {
  return {
    name,
    finalWeightInGrams: 100,
    finalWeightQuality: "Exact",
    totalNutrition: null,
    totalNutritionQuality: null,
    nutritionPer100Grams: null,
    nutritionPer100GramsQuality: null,
    ingredients: [],
    portions: [],
  };
}

function problem(status: number, code: string): ApiException {
  return new ApiException(status, code, null, null, {}, null);
}

// the server of the test: calculations by id, every call recorded
class FakeMeals implements MealApi {
  readonly sessions = new Map<string, MealSession>();
  readonly keys: string[] = [];
  readonly calls: string[] = [];
  failure: Error | null = null;
  confirmOutcome: "Confirmed" | "StalePreview" = "Confirmed";
  private next = 1;

  find = (id: string) => Promise.resolve(this.sessions.get(id) ?? null);

  create = (message: string, mealDate: string, purpose: "Diary" | "CreateDish", key: string) =>
    this.respond(`create ${message}`, key, () => this.save(session(`s${String(this.next++)}`, [message], { mealDate, purpose })));

  addMessage = (id: string, message: string, key: string) =>
    this.respond(`message ${message}`, key, () => {
      const current = this.require(id);
      return this.save({ ...current, messages: [...current.messages, message], previewToken: `${current.previewToken}+` });
    });

  setDishWeight = (current: MealSession, index: number, grams: number) =>
    this.respond(`weight ${String(index)} ${String(grams)}`, null, () => this.save({ ...this.require(current.id), previewToken: "changed" }));

  removeDish = (current: MealSession, index: number) =>
    this.respond(`remove ${String(index)}`, null, () => {
      const stored = this.require(current.id);
      return this.save({ ...stored, dishes: stored.dishes.filter((_, at) => at !== index), previewToken: "removed" });
    });

  chooseProduct = (current: MealSession, index: number, productId: number) =>
    this.respond(`choose ${String(index)} ${String(productId)}`, null, () => this.save({ ...this.require(current.id), previewToken: "chosen" }));

  estimateMissing = (id: string) => this.respond("estimate", null, () => this.require(id));

  confirm = (current: MealSession) =>
    this.respond("confirm", null, (): ConfirmResult => {
      const stored = this.require(current.id);
      if (this.confirmOutcome === "StalePreview") {
        return { outcome: "StalePreview", message: null, session: { ...stored, previewToken: "fresh" }, entries: [] };
      }
      const confirmed = this.save({ ...stored, status: "Confirmed" });
      return { outcome: "Confirmed", message: null, session: confirmed, entries: [] };
    });

  private respond<T>(call: string, key: string | null, answer: () => T): Promise<T> {
    this.calls.push(call);
    if (key !== null) this.keys.push(key);
    if (this.failure !== null) {
      const failure = this.failure;
      this.failure = null;
      return Promise.reject(failure);
    }
    return Promise.resolve(answer());
  }

  private require(id: string): MealSession {
    const found = this.sessions.get(id);
    if (found === undefined) throw problem(404, "meal_session_not_found");
    return found;
  }

  private save(value: MealSession): MealSession {
    this.sessions.set(value.id, value);
    return value;
  }
}

// local storage of the test; a broken one throws like a browser with blocked or full storage
class MemoryStore implements CaptureStore {
  sessionId: string | null = null;
  draft: string | null = null;
  broken = false;

  readSessionId = () => this.sessionId;
  writeSessionId = (id: string | null) => {
    this.sessionId = id;
  };
  readDraft = (): InputDraft | null => (this.draft === null ? null : (JSON.parse(this.draft) as InputDraft));
  writeDraft = (draft: InputDraft | null) => {
    if (this.broken) throw new DOMException("full", "QuotaExceededError");
    this.draft = draft === null ? null : JSON.stringify(draft);
  };
}

let keyNumber = 0;

function nextKey(): string {
  return "00000000-0000-4000-8000-" + String(++keyNumber).padStart(12, "0");
}

async function start(meals = new FakeMeals(), store = new MemoryStore()) {
  const capture = new CaptureState(meals, store, () => today, nextKey);
  await capture.load();
  return { capture, meals, store };
}

describe("CaptureState", () => {
  test("typed text is saved at once and comes back after a restart", async () => {
    const { capture, meals, store } = await start();

    capture.setText("гречка 150 г");

    expect(capture.saveStatus).toBe(captureText.saved);
    const { capture: restarted } = await start(meals, store);
    expect(restarted.text).toBe("гречка 150 г");
    expect(restarted.saveStatus).toBe(captureText.saved);
  });

  test("a new description takes the diary day, typed text keeps its own", async () => {
    const { capture } = await start();

    capture.open("2026-11-01");
    expect(capture.date).toBe("2026-11-01");

    capture.setText("чай");
    capture.open("2026-11-02");
    expect(capture.date).toBe("2026-11-01");
  });

  test("the parsed description becomes the calculation and leaves the saved input", async () => {
    const { capture, meals, store } = await start();
    capture.open("2026-11-02");
    capture.setText("  гречка 150 г ");
    const progress: string[] = [];

    await capture.submit(text => progress.push(text));

    expect(progress).toEqual(["Разбираю описание…"]);
    expect(meals.calls).toEqual(["create гречка 150 г"]);
    expect(capture.session?.mealDate).toBe("2026-11-02");
    expect(capture.text).toBe("");
    expect(store.draft).toBeNull();
    expect(store.sessionId).toBe(capture.session?.id);

    // the calculation is resumed after a restart from the server
    const { capture: restarted } = await start(meals, store);
    expect(restarted.session?.id).toBe(capture.session?.id);
  });

  test("an empty description is refused before any request", async () => {
    const { capture, meals } = await start();
    capture.setText("   ");

    await expect(capture.submit()).rejects.toThrow("Введите описание еды или уточнение.");
    expect(meals.calls).toEqual([]);
  });

  test("a clarification goes to the same calculation", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();
    const id = capture.session?.id;
    capture.setText("гречки было 150 г");
    const progress: string[] = [];

    await capture.submit(text => progress.push(text));

    expect(progress).toEqual(["Добавляю уточнение…"]);
    expect(capture.session?.id).toBe(id);
    expect(capture.session?.messages).toEqual(["гречка", "гречки было 150 г"]);
    expect(meals.calls).toEqual(["create гречка", "message гречки было 150 г"]);
  });

  test("a retry after a dropped connection sends the same key, the next description a new one", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    meals.failure = new NetworkError();

    await expect(capture.submit()).rejects.toThrow("Нет подключения к интернету. Набранный текст сохранён.");
    expect(capture.text).toBe("гречка");
    await capture.submit();
    capture.setText("чай");
    await capture.submit();

    expect(meals.keys[0]).toBe(meals.keys[1]);
    expect(meals.keys[2]).not.toBe(meals.keys[1]);
  });

  test("words typed while the description is on its way stay in the field", async () => {
    const { capture, store } = await start();
    capture.setText("гречка");

    const sending = capture.submit();
    capture.setText("гречка, ещё чай");
    await sending;

    expect(capture.session?.messages).toEqual(["гречка"]);
    expect(capture.text).toBe("гречка, ещё чай");
    expect(store.readDraft()).toMatchObject({ text: "гречка, ещё чай", sessionId: capture.session?.id });
  });

  test("a repeated clarification answered with a calculation written elsewhere leaves the screen", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    const written = capture.session;
    if (written === null) throw new Error("No calculation.");
    meals.addMessage = () => Promise.resolve({ ...written, status: "Confirmed" });
    capture.setText("ещё чай");

    await expect(capture.submit()).rejects.toThrow(captureText.sessionConfirmed);

    expect(capture.session).toBeNull();
    expect(store.sessionId).toBeNull();
    expect(capture.text).toBe("ещё чай");
  });

  test("confirmation waits for a decision about saved text of another record", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    meals.sessions.set("open", session("open", ["гречка"]));
    store.sessionId = "open";
    store.draft = JSON.stringify({ text: "ещё чай", mealDate: today, purpose: "Diary", sessionId: "other" });
    const { capture } = await start(meals, store);

    await expect(capture.confirm()).rejects.toThrow(captureText.blocked);

    expect(meals.calls).toEqual([]);
    expect(store.readDraft()?.text).toBe("ещё чай");
  });

  test("an unavailable recognition service keeps the text and says what to do", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    meals.failure = problem(502, "ai_unavailable");

    await expect(capture.submit()).rejects.toThrow(/^Сервис распознавания сейчас не отвечает/);
    expect(capture.session).toBeNull();
    expect(store.readDraft()?.text).toBe("гречка");
  });

  test("a failed save is shown and stops the description until it is repeated", async () => {
    const { capture, meals, store } = await start();
    store.broken = true;

    capture.setText("гречка");

    expect(capture.saveFailed).toBe(true);
    expect(capture.saveStatus).toBe(captureText.saveFailed);
    await expect(capture.submit()).rejects.toThrow("Не удалось сохранить набранный текст.");
    expect(meals.calls).toEqual([]);
    store.broken = false;
    capture.retrySave();
    expect(capture.saveStatus).toBe(captureText.saved);
  });

  test("confirmation writes the diary once and forgets the calculation", async () => {
    const { capture, meals, store } = await start();
    capture.open("2026-11-02");
    capture.setText("гречка");
    await capture.submit();

    const result = await capture.confirm();

    expect(result.session.status).toBe("Confirmed");
    expect(capture.session).toBeNull();
    expect(capture.date).toBe("2026-11-02");
    expect(store.sessionId).toBeNull();
    expect(meals.calls.filter(call => call === "confirm")).toHaveLength(1);
  });

  test("a changed calculation is shown again instead of being written", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();
    meals.confirmOutcome = "StalePreview";

    const result = await capture.confirm();

    expect(result.outcome).toBe("StalePreview");
    expect(capture.session?.previewToken).toBe("fresh");
  });

  test("a calculation written on another device leaves the screen, the typed text stays", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    capture.setText("ещё чай");
    meals.failure = problem(409, "meal_session_confirmed");

    await expect(capture.submit()).rejects.toThrow(captureText.sessionConfirmed);

    expect(capture.session).toBeNull();
    expect(capture.text).toBe("ещё чай");
    expect(store.sessionId).toBeNull();
    expect(store.readDraft()?.sessionId).toBeNull();
  });

  test("a calculation changed elsewhere is reloaded and the change is not repeated", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();
    const id = capture.session?.id ?? "";
    const stored = meals.sessions.get(id);
    if (stored !== undefined) meals.sessions.set(id, { ...stored, previewToken: "other device" });
    meals.failure = problem(412, "meal_session_changed");

    const failure = capture.setDishWeight(0, 200);

    await expect(failure).rejects.toBeInstanceOf(CalculationChanged);
    await expect(failure).rejects.toThrow("Расчёт уже изменился.");
    expect(capture.session?.previewToken).toBe("other device");
  });

  test("another product of the same name comes back as the new calculation", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();

    await capture.chooseProduct(1, 42);

    expect(meals.calls).toEqual(["create гречка", "choose 1 42"]);
    expect(capture.session?.previewToken).toBe("chosen");
  });

  test("a product no longer among the variants reloads the calculation", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();
    meals.failure = problem(404, "product_not_found");

    const failure = capture.chooseProduct(0, 7);

    await expect(failure).rejects.toBeInstanceOf(CalculationChanged);
    await expect(failure).rejects.toThrow("Этого продукта уже нет среди вариантов. Расчёт обновлён.");
  });

  test("a weight and a removed line come back as the new calculation", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();

    await capture.setDishWeight(1, 80);
    await capture.removeDish(0);

    expect(meals.calls).toEqual(["create гречка", "weight 1 80", "remove 0"]);
    expect(capture.session?.dishes.map(line => line.name)).toEqual(["огурец"]);
  });

  test("removing the last line starts afresh without a request", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    await capture.removeDish(0);

    await capture.removeDish(0);

    expect(meals.calls).toEqual(["create гречка", "remove 0"]);
    expect(capture.session).toBeNull();
    expect(store.sessionId).toBeNull();
  });

  test("estimation without a configured service says what else to do", async () => {
    const { capture, meals } = await start();
    capture.setText("гречка");
    await capture.submit();
    meals.failure = problem(503, "ai_not_configured");

    await expect(capture.estimateMissing()).rejects.toThrow(/^Подбор КБЖУ сейчас недоступен/);
    expect(capture.session).not.toBeNull();
  });

  test("restart drops the calculation and the text without touching the diary", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    capture.setText("уточнение");

    capture.restart();

    expect(capture.session).toBeNull();
    expect(capture.text).toBe("");
    expect(store.draft).toBeNull();
    expect(store.sessionId).toBeNull();
    expect(meals.calls).toEqual(["create гречка"]);
  });

  test("a confirmed calculation is not resumed after a restart", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    meals.sessions.set("old", session("old", ["гречка"], { status: "Confirmed" }));
    store.sessionId = "old";

    const { capture } = await start(meals, store);

    expect(capture.session).toBeNull();
    expect(store.sessionId).toBeNull();
  });

  test("text of a finished calculation waits for a choice and opens as a new description", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    meals.sessions.set("old", session("old", ["гречка"], { status: "Confirmed" }));
    store.draft = JSON.stringify({ text: "ещё чай", mealDate: "2026-11-01", purpose: "Diary", sessionId: "old" });

    const { capture } = await start(meals, store);
    expect(capture.blocked).toBe(true);
    capture.setText("ignored");
    expect(capture.text).toBe("");
    await expect(capture.submit()).rejects.toThrow(captureText.blocked);

    const asked: string[] = [];
    await capture.restoreDraft(title => {
      asked.push(title);
      return Promise.resolve(true);
    });

    expect(asked).toEqual(["Открыть как новое описание?"]);
    expect(capture.blocked).toBe(false);
    expect(capture.text).toBe("ещё чай");
    expect(capture.date).toBe("2026-11-01");
    expect(capture.session).toBeNull();
    expect(store.readDraft()?.sessionId).toBeNull();
  });

  test("text already sent to the calculation is reported as a copy", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    meals.sessions.set("open", session("open", ["гречка"]));
    store.sessionId = "open";
    store.draft = JSON.stringify({ text: "гречка", mealDate: today, purpose: "Diary", sessionId: "open" });

    const { capture } = await start(meals, store);

    expect(capture.draftProblem).toBe(captureText.submittedTwice);
    expect(capture.pendingDraft?.text).toBe("гречка");
  });

  test("discarded text is gone", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    store.draft = JSON.stringify({ text: "ещё чай", mealDate: today, purpose: "Diary", sessionId: "missing" });
    const { capture } = await start(meals, store);

    capture.discardDraft();

    expect(capture.blocked).toBe(false);
    expect(store.draft).toBeNull();
    expect(capture.text).toBe("");
  });

  test("an unreadable saved input is reported and left as it is", async () => {
    const store = new MemoryStore();
    store.draft = "{not json";

    const { capture } = await start(new FakeMeals(), store);

    expect(capture.draftProblem).toBe(captureText.unreadableDraft);
    expect(capture.pendingDraft).toBeNull();
    expect(store.draft).toBe("{not json");
  });

  test("a saved input with an invalid date is reported and left as it is", async () => {
    const prefix = "nutriflow.invalid-date-test.";
    const draft = { text: "чай", mealDate: "2026-02-30", purpose: "Diary", sessionId: null } as const;
    const store = browserStore(() => localStorage, prefix);
    try {
      store.writeDraft(draft);
      const capture = new CaptureState(new FakeMeals(), store, () => today);
      await capture.load();

      expect(capture.draftProblem).toBe(captureText.unreadableDraft);
      expect(capture.pendingDraft).toBeNull();
      expect(localStorage.getItem(prefix + "input-draft")).toBe(JSON.stringify(draft));
    } finally {
      store.writeDraft(null);
    }
  });

  test("a failed load is kept for the screen and repeated by the next call", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    store.sessionId = "s";
    const offline = new NetworkError();
    let calls = 0;
    meals.find = () => (++calls === 1 ? Promise.reject(offline) : Promise.resolve(null));
    const capture = new CaptureState(meals, store, () => today);

    await capture.load();
    expect(capture.loadError).toBe(offline);
    expect(capture.loaded).toBe(false);

    await capture.load();
    expect(capture.loadError).toBeNull();
    expect(capture.loaded).toBe(true);
  });
});

describe("retrying a new meal description across reload", () => {
  test("an expired sign-in during a retry keeps the original key across reauthentication", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    const create = meals.create;
    meals.create = async (...args) => {
      await create(...args);
      throw new NetworkError();
    };

    await expect(capture.submit()).rejects.toThrow("Нет подключения");
    const originalKey = meals.keys[0];
    const originalSession = meals.sessions.get("s1");
    expect(originalSession).toBeDefined();

    meals.create = create;
    meals.failure = problem(401, "unauthorized");
    await expect(capture.submit()).rejects.toThrow();
    expect(store.readDraft()?.createKey).toBe(originalKey);

    meals.create = (message, date, purpose, key) =>
      key === originalKey && originalSession !== undefined
        ? Promise.resolve(originalSession)
        : create(message, date, purpose, key);
    const { capture: reauthenticated } = await start(meals, store);
    await reauthenticated.submit();
    expect(reauthenticated.session).toEqual(originalSession);
    expect(meals.sessions.size).toBe(1);
    expect(store.readDraft()).toBeNull();
  });

  test("restoring an unresolved description over a different open calculation keeps its key and payload", async () => {
    const { capture, meals, store } = await start();
    const mealDate = "2026-10-28";
    capture.open(mealDate);
    capture.setPurpose("CreateDish");
    capture.setText("гречка");
    meals.failure = new NetworkError();
    await expect(capture.submit()).rejects.toThrow();
    const savedDraft = store.readDraft();
    expect(savedDraft?.createKey).toBe(meals.keys[0]);

    const other = session("other", ["чай"]);
    meals.sessions.set(other.id, other);
    store.writeSessionId(other.id);
    const { capture: reloaded } = await start(meals, store);
    expect(reloaded.blocked).toBe(true);
    await reloaded.restoreDraft(() => Promise.resolve(true));
    expect(reloaded.session).toBeNull();
    expect(store.readDraft()).toEqual(savedDraft);

    await reloaded.submit();
    expect(meals.keys[1]).toBe(meals.keys[0]);
    expect(reloaded.session).toMatchObject({ messages: ["гречка"], mealDate, purpose: "CreateDish" });
    expect(meals.sessions.get(other.id)).toEqual(other);
  });

  test("stores one key with the exact input before sending and reuses it even after a later-day reload", async () => {
    const { capture, meals, store } = await start();
    capture.open("2026-10-28");
    capture.setPurpose("CreateDish");
    capture.setText("  гречка и огурец ");
    const create = meals.create;
    meals.create = (message, date, purpose, key) => {
      expect(store.readDraft()).toEqual({
        text: "  гречка и огурец ", mealDate: date, purpose, sessionId: null, createKey: key,
      });
      return create(message, date, purpose, key);
    };

    meals.failure = new NetworkError();
    await expect(capture.submit()).rejects.toThrow("Нет подключения");
    const reloaded = new CaptureState(meals, store, () => "2026-11-20", nextKey);
    await reloaded.load();
    reloaded.open("2026-11-20");
    await reloaded.submit();

    expect(meals.keys[1]).toBe(meals.keys[0]);
    expect(reloaded.session).toMatchObject({
      messages: ["гречка и огурец"], mealDate: "2026-10-28", purpose: "CreateDish",
    });
    expect(store.draft).toBeNull();

    // an intentional second record, even with the same description, is a different operation
    await reloaded.confirm();
    reloaded.open("2026-10-28");
    reloaded.setPurpose("CreateDish");
    reloaded.setText("  гречка и огурец ");
    await reloaded.submit();
    expect(meals.keys[2]).not.toBe(meals.keys[0]);
  });

  test.each([
    ["editing then retyping", (capture: CaptureState) => {
      capture.setText("салат");
      capture.setText("гречка");
    }],
    ["changing purpose", (capture: CaptureState) => {
      capture.setPurpose("CreateDish");
    }],
    ["clearing and changing the day", (capture: CaptureState) => {
      capture.setText("");
      capture.open("2026-11-02");
      capture.setText("гречка");
    }],
    ["intentionally starting over", (capture: CaptureState) => {
      capture.restart();
      capture.setText("гречка");
    }],
    ["discarding and retyping", (capture: CaptureState) => {
      capture.discardDraft();
      capture.setText("гречка");
    }],
  ] as const)("%s invalidates the previously sent key", async (_label, change) => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    meals.failure = new NetworkError();
    await expect(capture.submit()).rejects.toThrow("Нет подключения");

    change(capture);
    expect(store.readDraft()?.createKey).toBeUndefined();
    const { capture: reloaded } = await start(meals, store);
    await reloaded.submit();
    expect(meals.keys[1]).not.toBe(meals.keys[0]);
  });

  test("retains a key for an unknown result but clears it after a definitive refusal", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    meals.failure = problem(503, "service_unavailable");
    await expect(capture.submit()).rejects.toThrow();
    expect(store.readDraft()?.createKey).toBe(meals.keys[0]);

    const { capture: second } = await start(meals, store);
    meals.failure = problem(400, "validation_failed");
    await expect(second.submit()).rejects.toThrow();
    expect(meals.keys[1]).toBe(meals.keys[0]);
    expect(store.readDraft()).toMatchObject({ text: "гречка" });
    expect(store.readDraft()?.createKey).toBeUndefined();

    const { capture: third } = await start(meals, store);
    await third.submit();
    expect(meals.keys[2]).not.toBe(meals.keys[0]);
  });

  test("a failed local write does not send an unrecoverable creation request", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    store.broken = true;
    await expect(capture.submit()).rejects.toThrow("Не удалось сохранить набранный текст");
    expect(meals.calls).toEqual([]);
    expect(store.readDraft()?.text).toBe("гречка");
    expect(capture.saveFailed).toBe(true);

    store.broken = false;
    capture.retrySave();
    const key = store.readDraft()?.createKey;
    expect(key).toBeDefined();
    const { capture: reloaded } = await start(meals, store);
    await reloaded.submit();
    expect(meals.keys).toEqual([key]);
  });

  test("an invalid stored key does not prevent recovering the text or go to the server", async () => {
    const store = new MemoryStore();
    store.writeDraft({ text: "гречка", mealDate: today, purpose: "Diary", sessionId: null, createKey: "invalid" });
    const { capture, meals } = await start(new FakeMeals(), store);
    expect(capture.text).toBe("гречка");
    await capture.submit();
    expect(meals.keys[0]).not.toBe("invalid");
  });

  test("the restored key is isolated to its account", async () => {
    const ids = ["draft-retry-a", "draft-retry-b"] as const;
    const stores = ids.map(id => accountStore(id, null, () => Promise.resolve()));
    const meals = new FakeMeals();
    try {
      const first = new CaptureState(meals, stores[0], () => today, nextKey);
      await first.load();
      first.setText("гречка");
      meals.failure = new NetworkError();
      await expect(first.submit()).rejects.toThrow();
      const originalKey = meals.keys[0];
      expect(stores[0]?.readDraft()?.createKey).toBe(originalKey);
      stores[0]?.close();

      const second = new CaptureState(meals, stores[1], () => today, nextKey);
      await second.load();
      expect(second.text).toBe("");
      second.setText("гречка");
      await second.submit();
      expect(meals.keys[1]).not.toBe(originalKey);

      const firstAgain = new CaptureState(meals, accountStore(ids[0], null, () => Promise.resolve()), () => today, nextKey);
      await firstAgain.load();
      await firstAgain.submit();
      expect(meals.keys[2]).toBe(originalKey);
    } finally {
      for (const store of stores) store.close();
      for (const id of ids) localStorage.removeItem("nutriflow." + id + ".input-draft");
    }
  });

  test("a recovered creation that was already confirmed does not leave an already-sent copy", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    meals.failure = new NetworkError();
    await expect(capture.submit()).rejects.toThrow();
    const { capture: reloaded } = await start(meals, store);
    meals.create = () => Promise.resolve(session("already-written", ["гречка"], { status: "Confirmed" }));

    await expect(reloaded.submit()).rejects.toThrow(captureText.sessionConfirmed);
    expect(reloaded.session).toBeNull();
    expect(reloaded.text).toBe("");
    expect(store.draft).toBeNull();
  });
});

// a calculation from the catalog or the dishes: no recognition, the same confirmation as a description
describe("CaptureState.start", () => {
  const refuse = () => Promise.reject(new Error("Nothing to replace, no question expected."));

  function made(meals: FakeMeals, id: string, purpose: "Diary" | "CreateDish" = "Diary", mealDate = today) {
    return () => {
      meals.calls.push(`manual ${id}`);
      return Promise.resolve(meals.sessions.set(id, session(id, ["Ручной ввод"], { purpose, mealDate })).get(id) as MealSession);
    };
  }

  test("an empty input starts without a question and the calculation is resumed after a restart", async () => {
    const { capture, meals, store } = await start();

    expect(await capture.start(made(meals, "m1", "Diary", "2026-11-02"), refuse)).toBe(true);

    expect(capture.session?.id).toBe("m1");
    expect(capture.date).toBe("2026-11-02");
    expect(store.sessionId).toBe("m1");
    const { capture: restarted } = await start(meals, store);
    expect(restarted.session?.id).toBe("m1");
  });

  test("typed text is replaced only when the user agrees", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка 150 г");
    let asked = 0;

    expect(await capture.start(made(meals, "m1"), () => Promise.resolve(++asked < 0))).toBe(false);
    expect(asked).toBe(1);
    expect(meals.calls).toEqual([]);
    expect(capture.session).toBeNull();
    expect(capture.text).toBe("гречка 150 г");

    expect(await capture.start(made(meals, "m1"), () => Promise.resolve(true))).toBe(true);
    expect(capture.session?.id).toBe("m1");
    expect(capture.text).toBe("");
    expect(store.draft).toBeNull();
  });

  test("an open calculation is replaced only when the user agrees", async () => {
    const { capture, meals } = await start();
    await capture.start(made(meals, "m1"), refuse);

    expect(await capture.start(made(meals, "m2"), () => Promise.resolve(false))).toBe(false);
    expect(capture.session?.id).toBe("m1");

    expect(await capture.start(made(meals, "m2"), () => Promise.resolve(true))).toBe(true);
    expect(capture.session?.id).toBe("m2");
  });

  test("a waiting saved text blocks the start until it is decided", async () => {
    const store = new MemoryStore();
    store.draft = JSON.stringify({ text: "старый текст", mealDate: today, purpose: "Diary", sessionId: "gone" } satisfies InputDraft);
    const { capture, meals } = await start(new FakeMeals(), store);
    expect(capture.blocked).toBe(true);

    await expect(capture.start(made(meals, "m1"), refuse)).rejects.toThrow(captureText.blocked);
    expect(meals.calls).toEqual([]);

    capture.discardDraft();
    expect(await capture.start(made(meals, "m1"), refuse)).toBe(true);
  });

  test("a dish from products is a dish calculation, a portion of a saved dish a diary one", async () => {
    const { capture, meals } = await start();

    await capture.start(made(meals, "d1", "CreateDish"), refuse);
    expect(capture.purpose).toBe("CreateDish");
    await capture.confirm();
    expect(capture.purpose).toBe("Diary");

    await capture.start(made(meals, "p1", "Diary"), refuse);
    expect(capture.purpose).toBe("Diary");
  });

  test("after a failed read of the saved input nothing replaces it", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    store.sessionId = "s";
    store.draft = JSON.stringify({ text: "гречка 150 г", mealDate: today, purpose: "Diary", sessionId: null } satisfies InputDraft);
    const offline = new NetworkError();
    meals.find = () => Promise.reject(offline);
    const capture = new CaptureState(meals, store, () => today);
    await capture.load();

    capture.setPurpose("CreateDish");
    await expect(capture.start(made(meals, "m1"), refuse)).rejects.toBe(offline);

    expect(meals.calls).toEqual([]);
    expect(store.sessionId).toBe("s");
    expect(JSON.parse(store.draft) as InputDraft).toMatchObject({ text: "гречка 150 г", purpose: "Diary" });
  });

  test("a failed request keeps the typed text and the calculation on screen", async () => {
    const { capture, meals } = await start();
    await capture.start(made(meals, "m1"), refuse);
    capture.setText("ещё чай");

    await expect(capture.start(() => Promise.reject(new NetworkError()), () => Promise.resolve(true))).rejects.toBeInstanceOf(NetworkError);

    expect(capture.session?.id).toBe("m1");
    expect(capture.text).toBe("ещё чай");
  });

  test("recognised speech joins the text typed while it was recorded and is saved", async () => {
    const { capture, meals, store } = await start();
    capture.setText("гречка");
    // the recording started here; the field changed before its words came back
    capture.setText("гречка 150 г");

    capture.appendTranscript("  и чай без сахара ");

    expect(capture.text).toBe("гречка 150 г\nи чай без сахара");
    const { capture: restarted } = await start(meals, store);
    expect(restarted.text).toBe("гречка 150 г\nи чай без сахара");
  });

  test("speech recognised while the description is on its way stays in the field without the sent text", async () => {
    const { capture, store } = await start();
    capture.setText("гречка");

    const sending = capture.submit();
    capture.appendTranscript("ещё чай");
    await sending;

    expect(capture.session?.messages).toEqual(["гречка"]);
    // the sent description would go to the calculation a second time with the next clarification
    expect(capture.text).toBe("ещё чай");
    expect(store.readDraft()).toMatchObject({ text: "ещё чай", sessionId: capture.session?.id });
  });

  test("speech recognised while the calculation is written stays as a new description", async () => {
    const { capture, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    capture.setText("без уточнения");

    const confirming = capture.confirm();
    capture.appendTranscript("на ужин чай");
    await confirming;

    expect(capture.session).toBeNull();
    expect(capture.text).toBe("на ужин чай");
    expect(store.readDraft()).toMatchObject({ text: "на ужин чай", sessionId: null, purpose: "Diary" });
  });

  test("text left in the field at confirmation goes with the written calculation", async () => {
    const { capture, store } = await start();
    capture.setText("гречка");
    await capture.submit();
    capture.setText("без уточнения");

    await capture.confirm();

    expect(capture.text).toBe("");
    expect(store.readDraft()).toBeNull();
  });

  test("speech recognised while a catalog calculation replaces the input stays for the new one", async () => {
    const { capture, meals, store } = await start();
    capture.setText("старый текст");

    await capture.start(made(meals, "m1"), () => {
      // the words come while the question about replacing is open
      capture.appendTranscript("и чай");
      return Promise.resolve(true);
    });

    expect(capture.session?.id).toBe("m1");
    expect(capture.text).toBe("и чай");
    expect(store.readDraft()).toMatchObject({ text: "и чай", sessionId: "m1" });
  });

  test("speech that does not fit the limit changes nothing", async () => {
    const { capture } = await start();
    const typed = "а".repeat(captureText.maximumLength - 3);
    capture.setText(typed);

    expect(() => {
      capture.appendTranscript("чай");
    }).toThrow("Общий лимит описания — 4000 символов. Превышение: 1.");
    expect(capture.text).toBe(typed);
  });

  test("speech waits while saved text of another record needs a decision", async () => {
    const meals = new FakeMeals();
    const store = new MemoryStore();
    store.draft = JSON.stringify({ text: "старый текст", mealDate: today, purpose: "Diary", sessionId: "gone" } satisfies InputDraft);
    const { capture } = await start(meals, store);
    expect(capture.blocked).toBe(true);

    expect(() => {
      capture.appendTranscript("чай");
    }).toThrow(captureText.blocked);
    expect(store.readDraft()?.text).toBe("старый текст");
  });

  test("speech before the saved input is read does not replace it", () => {
    const capture = new CaptureState(new FakeMeals(), new MemoryStore(), () => today);

    expect(() => {
      capture.appendTranscript("чай");
    }).toThrow();
    expect(capture.text).toBe("");
  });
});
