import { ApiException } from "../api/errors";
import { IdempotentAction, isDefiniteIdempotentFailure } from "../api/idempotency";
import * as meals from "../api/meals";
import type { ConfirmResult, MealSession } from "../api/meals";
import { Emitter } from "../ui/emitter";
import * as captureText from "./captureText";
import type { Purpose } from "./captureText";
import { parseIsoDate, today as currentDay } from "./dates";

// typed text that has not reached a calculation yet, with the day and the calculation it was meant for
export type InputDraft = {
  text: string;
  mealDate: string;
  purpose: Purpose;
  sessionId: string | null;
  // an unresolved creation attempt for this exact stored description, not a key for another operation
  createKey?: string;
};

type PendingCreate = Pick<InputDraft, "text" | "mealDate" | "purpose"> & { key: string };

function savedCreate(draft: InputDraft): PendingCreate | null {
  const { createKey: key, text, mealDate, purpose } = draft;
  if (
    draft.sessionId !== null || typeof key !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key) ||
    key === "00000000-0000-0000-0000-000000000000"
  ) {
    return null;
  }
  return { key, text, mealDate, purpose };
}

export type MealApi = {
  find: (id: string) => Promise<MealSession | null>;
  create: (message: string, mealDate: string, purpose: Purpose, key: string) => Promise<MealSession>;
  addMessage: (id: string, message: string, key: string) => Promise<MealSession>;
  setDishWeight: (session: MealSession, index: number, grams: number) => Promise<MealSession>;
  removeDish: (session: MealSession, index: number) => Promise<MealSession>;
  chooseProduct: (session: MealSession, index: number, productId: number) => Promise<MealSession>;
  estimateMissing: (id: string) => Promise<MealSession>;
  confirm: (session: MealSession) => Promise<ConfirmResult>;
};

// where the device keeps the typed text and the calculation that is not written down yet
export type CaptureStore = {
  readSessionId: () => string | null;
  writeSessionId: (id: string | null) => void;
  // throws when the saved text cannot be read; it is left as it is until the user decides
  readDraft: () => InputDraft | null;
  writeDraft: (draft: InputDraft | null) => void;
};

export const serverMeals: MealApi = {
  find: meals.findSession,
  create: meals.createSession,
  addMessage: meals.addMessage,
  setDishWeight: meals.setDishWeight,
  removeDish: meals.removeDish,
  chooseProduct: meals.chooseProduct,
  estimateMissing: meals.estimateMissing,
  confirm: meals.confirmSession,
};

// keys of one account on a shared browser start with its id, so another account never sees the typed text
export function browserStore(storage: () => Storage = () => localStorage, prefix = "nutriflow."): CaptureStore {
  const draftKey = `${prefix}input-draft`;
  const sessionKey = `${prefix}meal-session`;
  return {
    readSessionId: () => {
      try {
        return storage().getItem(sessionKey);
      } catch {
        return null;
      }
    },
    writeSessionId: id => {
      // without it only resuming after a restart is lost; the calculation itself is on screen and on the server
      try {
        if (id === null) storage().removeItem(sessionKey);
        else storage().setItem(sessionKey, id);
      } catch {
        // nothing to tell: the next calculation tries again
      }
    },
    readDraft: () => {
      const text = storage().getItem(draftKey);
      if (text === null) return null;
      const draft = JSON.parse(text) as unknown;
      if (!isDraft(draft)) throw new Error("The saved input has an unknown shape.");
      return draft;
    },
    writeDraft: draft => {
      if (draft === null) storage().removeItem(draftKey);
      else storage().setItem(draftKey, JSON.stringify(draft));
    },
  };
}

// the typed text stays on this device; the open calculation belongs to the account, so another device of the same
// account continues it. writes go out in order: a slow answer to an older one cannot bring back a finished calculation.
// close() ends the queue with the sign-in: a write still waiting would otherwise go out with the next person's cookie
export function accountStore(
  userId: string,
  pendingSessionId: string | null,
  savePending: (id: string | null) => Promise<void>,
  storage: () => Storage = () => localStorage,
): CaptureStore & { close: () => void } {
  const device = browserStore(storage, `nutriflow.${userId}.`);
  let current = pendingSessionId;
  let open = true;
  let saving: Promise<void> = Promise.resolve();
  return {
    readDraft: device.readDraft,
    writeDraft: device.writeDraft,
    readSessionId: () => current,
    writeSessionId: id => {
      if (!open || id === current) return;
      current = id;
      // without it only resuming on another device or after a restart is lost, as with the device storage before
      saving = saving.then(() => (open ? savePending(id) : undefined)).catch(() => undefined);
    },
    close: () => {
      open = false;
    },
  };
}

function isDraft(value: unknown): value is InputDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.text === "string" &&
    typeof draft.mealDate === "string" &&
    parseIsoDate(draft.mealDate) !== null &&
    (draft.purpose === "Diary" || draft.purpose === "CreateDish") &&
    (draft.sessionId === null || typeof draft.sessionId === "string")
  );
}

// the calculation on screen is outdated or gone; the state already shows what is current, the form that started
// the change closes behind the dialog
export class CalculationChanged extends Error {
  override readonly name = "CalculationChanged";
}

// a refused change that the current calculation explains: it is read again and shown instead
function calculationChangedText(code: string): string | null {
  switch (code) {
    case "meal_session_changed": return "Расчёт уже изменился. Посмотрите его ещё раз и повторите правку.";
    case "dish_not_found": return "Этой строки в расчёте уже нет. Расчёт обновлён.";
    case "product_not_found": return "Этого продукта уже нет среди вариантов. Расчёт обновлён.";
    default: return null;
  }
}

// the food input: the calculation that is not written down yet and the typed text, kept on the device after every
// change. it outlives the input screen, so leaving the section keeps both (CaptureState of the blazor client)
export class CaptureState extends Emitter {
  session: MealSession | null = null;
  purpose: Purpose = "Diary";
  date: string;
  text = "";
  // saved text of another calculation, or text that could not be read: it waits for an explicit choice
  pendingDraft: InputDraft | null = null;
  draftProblem: string | null = null;
  saveStatus = "";
  saveFailed = false;
  loaded = false;
  loadError: unknown = null;
  private loading: Promise<void> | null = null;
  // creation can be retried after a reload; clarification is scoped to the open calculation
  private pendingCreate: PendingCreate | null = null;
  private readonly submitClarification: IdempotentAction;

  constructor(
    private readonly api: MealApi = serverMeals,
    private readonly store: CaptureStore = browserStore(),
    private readonly today: () => string = currentDay,
    private readonly newKey: () => string = () => crypto.randomUUID(),
  ) {
    super();
    this.date = today();
    this.submitClarification = new IdempotentAction(newKey);
  }

  get blocked(): boolean {
    return this.pendingDraft !== null || this.draftProblem !== null;
  }

  // once; a failed load is repeated by the next call, and its error stays in loadError for the screen
  load(): Promise<void> {
    this.loading ??= this.loadSaved().catch((error: unknown) => {
      this.loading = null;
      this.loadError = error;
      this.emit();
    });
    return this.loading;
  }

  // the saved input is read before anything may replace it: after a failed read the text on the device is unknown
  async ensureLoaded(): Promise<void> {
    await this.load();
    if (this.loaded) return;
    if (this.loadError instanceof Error) throw this.loadError;
    throw new Error("Не удалось открыть сохранённый ввод. Повторите.");
  }

  private async loadSaved(): Promise<void> {
    this.loadError = null;
    this.session = null;
    this.text = "";
    this.purpose = "Diary";
    this.date = this.today();
    const id = this.store.readSessionId();
    if (id !== null) {
      const session = await this.api.find(id);
      if (session !== null && session.status !== "Confirmed") this.useSession(session);
      else this.store.writeSessionId(null);
    }

    this.readDraft();
    this.loaded = true;
    this.emit();
  }

  private readDraft(): void {
    this.pendingCreate = null;
    this.pendingDraft = null;
    this.draftProblem = null;
    this.saveFailed = false;
    this.saveStatus = "";
    let draft: InputDraft | null;
    try {
      draft = this.store.readDraft();
    } catch {
      this.draftProblem = captureText.unreadableDraft;
      return;
    }

    if (draft === null) return;
    const session = this.session;
    const matching =
      draft.sessionId === (session?.id ?? null) &&
      (session === null || (draft.mealDate === session.mealDate && draft.purpose === this.purpose));
    const alreadySubmitted = session !== null && captureText.matchesLastSubmitted(draft.text, session.messages);
    if (!matching || alreadySubmitted) {
      this.pendingDraft = draft;
      if (alreadySubmitted) this.draftProblem = captureText.submittedTwice;
      return;
    }

    this.text = draft.text;
    if (session === null) {
      this.date = draft.mealDate;
      this.purpose = draft.purpose;
      this.pendingCreate = savedCreate(draft);
    }

    this.saveStatus = captureText.saved;
  }

  // the input opened from the diary: a new description goes to the shown day, typed text keeps its own day
  open(diaryDate: string): void {
    if (this.session === null && !this.blocked && this.text.trim() === "" && this.date !== diaryDate) {
      this.pendingCreate = null;
      this.date = diaryDate;
      this.emit();
    }
  }

  setPurpose(purpose: Purpose): void {
    if (!this.loaded || this.session !== null || this.blocked || this.purpose === purpose) return;
    this.pendingCreate = null;
    this.purpose = purpose;
    this.persist();
  }

  // every change is written at once: local storage is synchronous, so there is no pause to lose words in
  setText(text: string): void {
    if (this.blocked) return;
    if (this.text !== text) this.pendingCreate = null;
    this.text = text;
    this.persist();
  }

  // An empty editor can follow the calendar while the recording is being transcribed.
  bindTranscript(): (text: string) => void {
    const { date, purpose } = this;
    const sessionId = this.session?.id;
    return text => {
      this.requireUnblocked();
      if (this.session?.id === sessionId && this.purpose === purpose) {
        this.open(date);
        if (this.date === date) {
          this.appendTranscript(text);
          return;
        }
      }
      throw new Error("Запись изменилась. Вернитесь к исходной записи и повторите распознавание.");
    };
  }

  // recognised speech joins the text as it is when the answer comes, not as it was when the recording started: words
  // typed meanwhile stay. throws when the words cannot join it, so the voice input keeps them for another try
  appendTranscript(transcript: string): void {
    if (!this.loaded) throw new Error("Не удалось открыть сохранённый ввод. Повторите.");
    this.requireUnblocked();
    this.setText(captureText.appendTranscript(this.text, transcript));
  }

  retrySave(): void {
    if (this.blocked) return;
    this.persist();
    this.requireSaved();
  }

  private persist(): void {
    const empty = this.text.trim() === "";
    try {
      // an empty input is no saved text at all, its day and purpose are kept only with text
      this.store.writeDraft(empty ? null : this.capture());
      this.saveFailed = false;
      this.saveStatus = empty ? "" : captureText.saved;
    } catch {
      this.saveFailed = true;
      this.saveStatus = captureText.saveFailed;
    }

    this.emit();
  }

  private capture(): InputDraft {
    const pending = this.matchingCreate();
    return {
      text: this.text,
      mealDate: this.session?.mealDate ?? this.date,
      purpose: this.purpose,
      sessionId: this.session?.id ?? null,
      ...(pending === null ? {} : { createKey: pending.key }),
    };
  }

  private matchingCreate(): PendingCreate | null {
    const pending = this.pendingCreate;
    if (
      pending === null || this.session !== null ||
      pending.text !== this.text || pending.mealDate !== this.date || pending.purpose !== this.purpose
    ) {
      return null;
    }
    return pending;
  }

  private async createFromDescription(): Promise<MealSession> {
    const retry = this.matchingCreate();
    const pending = retry ?? {
      key: this.newKey(), text: this.text, mealDate: this.date, purpose: this.purpose,
    };
    this.pendingCreate = pending;
    // save the key and its payload together before sending. If saving fails, a reload could retry as a new request.
    this.persist();
    this.requireSaved();

    try {
      return await this.api.create(pending.text.trim(), pending.mealDate, pending.purpose, pending.key);
    } catch (error) {
      // an expired sign-in can reject a retry before the server checks whether the original request succeeded
      const expiredOnRetry = retry !== null && error instanceof ApiException && error.status === 401;
      if (this.pendingCreate === pending && !expiredOnRetry && isDefiniteIdempotentFailure(error)) {
        this.pendingCreate = null;
        this.persist();
      }
      throw error;
    }
  }

  // a failed save stops the action that needs the saved text
  requireSaved(): void {
    if (this.saveFailed) throw new Error("Не удалось сохранить набранный текст. Нажмите «Повторить сохранение».");
  }

  // the description or a clarification goes to the recognition service; the text stays saved until a calculation has it
  async submit(showProgress?: (text: string) => void): Promise<void> {
    this.requireUnblocked();
    this.requireSaved();
    const before = this.text;
    const message = before.trim();
    if (message.length === 0) throw new Error("Введите описание еды или уточнение.");

    const current = this.session;
    showProgress?.(current === null ? "Разбираю описание…" : "Добавляю уточнение…");
    let next: MealSession;
    try {
      if (current === null) {
        next = await this.createFromDescription();
      } else {
        next = await this.submitClarification.run({ session: current.id, message }, key => this.api.addMessage(current.id, message, key));
      }
    } catch (error) {
      if (current !== null && isGone(error)) throw this.drop(error);
      throw captureText.aiFailure(error);
    }

    // a repeated key returns the calculation as it is now, which may have been written on another device meanwhile
    if (next.status === "Confirmed") {
      if (current === null) {
        this.pendingCreate = null;
        // the recovered creation already reached the diary; keep only text added after it was sent
        this.keepAddedSince(before);
      }
      throw this.drop(captureText.sessionConfirmed);
    }

    this.store.writeSessionId(next.id);
    this.useSession(next);
    // an on-screen keyboard or a recording can add words while the request runs: words the server has not seen stay
    this.keepAddedSince(before);
    this.emit();
  }

  // a calculation made without recognition (a catalog product, a saved dish, a dish from products) takes the place of
  // the one on screen and of the typed text only when the user agrees; false leaves both as they are
  async start(create: () => Promise<MealSession>, confirmReplace: () => Promise<boolean>): Promise<boolean> {
    await this.ensureLoaded();
    this.requireUnblocked();
    // words that arrive while the user decides are not part of what they agreed to replace
    const before = this.text;
    if ((this.session !== null || this.text.trim() !== "") && !(await confirmReplace())) return false;
    const next = await create();
    this.store.writeSessionId(next.id);
    this.useSession(next);
    this.keepAddedSince(before);
    this.emit();
    return true;
  }

  async refresh(): Promise<void> {
    const session = this.requireSession();
    const found = await this.api.find(session.id);
    if (found === null || found.status === "Confirmed") {
      throw this.drop(found === null ? captureText.sessionMissing : captureText.sessionConfirmed);
    }

    this.useSession(found);
    this.emit();
  }

  setDishWeight(index: number, grams: number): Promise<void> {
    return this.change(session => this.api.setDishWeight(session, index, grams));
  }

  // without the last food there is nothing left to write down
  async removeDish(index: number): Promise<void> {
    if (this.requireSession().dishes.length === 1) {
      this.restart();
      return;
    }

    await this.change(session => this.api.removeDish(session, index));
  }

  chooseProduct(index: number, productId: number): Promise<void> {
    return this.change(session => this.api.chooseProduct(session, index, productId));
  }

  async estimateMissing(): Promise<void> {
    try {
      await this.change(session => this.api.estimateMissing(session.id));
    } catch (error) {
      if (error instanceof CalculationChanged) throw error;
      throw captureText.aiFailure(error);
    }
  }

  private async change(apply: (session: MealSession) => Promise<MealSession>): Promise<void> {
    const session = this.requireSession();
    let changed: MealSession;
    try {
      changed = await apply(session);
    } catch (error) {
      if (isGone(error)) throw this.drop(error);
      const changedText = error instanceof ApiException ? calculationChangedText(error.code) : null;
      if (changedText !== null) {
        await this.refresh();
        throw new CalculationChanged(changedText);
      }
      throw error;
    }

    this.useSession(changed);
    this.emit();
  }

  // a written calculation leaves the screen with its saved text; any other outcome shows the calculation as it is now
  async confirm(): Promise<ConfirmResult> {
    // the written calculation takes its saved text with it, so saved text of another record needs a decision first
    this.requireUnblocked();
    const session = this.requireSession();
    const before = this.text;
    let result: ConfirmResult;
    try {
      result = await this.api.confirm(session);
    } catch (error) {
      if (isGone(error)) throw this.drop(error);
      throw error;
    }

    if (result.session.status === "Confirmed") {
      this.store.writeSessionId(null);
      this.session = null;
      this.date = result.session.mealDate;
      this.purpose = "Diary";
      this.keepAddedSince(before);
    } else {
      this.useSession(result.session);
    }

    this.emit();
    return result;
  }

  // the calculation leaves the screen, the diary does not change
  restart(): void {
    this.requireUnblocked();
    this.store.writeDraft(null);
    this.pendingCreate = null;
    this.store.writeSessionId(null);
    this.session = null;
    this.text = "";
    this.saveFailed = false;
    this.saveStatus = "";
    this.emit();
  }

  // confirm(title, message, accept) asks the user; false keeps everything as it is
  async restoreDraft(confirm: (title: string, message: string, accept: string) => Promise<boolean>): Promise<void> {
    const draft = this.pendingDraft;
    if (draft === null) throw new Error("Сохранённого текста уже нет.");
    const previous = draft.sessionId === null ? null : await this.api.find(draft.sessionId);
    const resumable = previous !== null && previous.status !== "Confirmed" ? previous : null;
    if (
      resumable !== null &&
      captureText.matchesLastSubmitted(draft.text, resumable.messages) &&
      !(await confirm("Вернуть уже отправленный текст?", "Это уточнение уже есть в расчёте. Восстановление позволит отправить его ещё раз.", "Вернуть"))
    ) {
      return;
    }

    if (
      this.session !== null &&
      this.session.id !== resumable?.id &&
      !(await confirm("Восстановить текст?", "Текущий расчёт будет заменён на экране. Записи дневника не изменятся.", "Восстановить"))
    ) {
      return;
    }

    if (
      draft.sessionId !== null &&
      resumable === null &&
      !(await confirm("Открыть как новое описание?", "Исходный расчёт завершён или недоступен. Текст не будет добавлен к другому расчёту.", "Открыть"))
    ) {
      return;
    }

    const pending = savedCreate(draft);
    const restored = {
      text: draft.text,
      mealDate: resumable?.mealDate ?? draft.mealDate,
      purpose: resumable !== null ? captureText.purposeOf(resumable) : draft.purpose,
      sessionId: resumable?.id ?? null,
      ...(pending === null ? {} : { createKey: pending.key }),
    };
    this.store.writeDraft(restored);
    this.pendingCreate = pending;
    this.session = resumable;
    this.date = restored.mealDate;
    this.purpose = restored.purpose;
    this.text = draft.text;
    this.store.writeSessionId(resumable?.id ?? null);
    this.pendingDraft = null;
    this.draftProblem = null;
    this.saveFailed = false;
    this.saveStatus = captureText.saved;
    this.emit();
  }

  discardDraft(): void {
    this.store.writeDraft(null);
    this.pendingCreate = null;
    this.pendingDraft = null;
    this.draftProblem = null;
    this.saveFailed = false;
    this.text = "";
    this.saveStatus = "";
    this.emit();
  }

  reloadDraft(): void {
    this.readDraft();
    this.emit();
  }

  // the text that was in the field when a request started leaves with it; words that came meanwhile stay as new input.
  // a recognised recording joins on a new line, so it is told apart from the text before it; any other edit keeps the
  // whole field: nothing the server has not seen is dropped
  private keepAddedSince(before: string): void {
    const added = this.text.startsWith(`${before}
`) ? this.text.slice(before.length + 1) : this.text;
    if (added.trim() === "" || this.text.trim() === before.trim()) {
      this.clearSubmittedInput();
      return;
    }

    this.text = added.trim();
    this.persist();
  }

  private clearSubmittedInput(): void {
    this.text = "";
    this.pendingDraft = null;
    this.draftProblem = null;
    try {
      this.store.writeDraft(null);
      this.saveFailed = false;
      this.saveStatus = "";
    } catch {
      this.draftProblem = "Расчёт сохранён, но не удалось убрать отправленный текст. Проверьте восстановление ввода.";
    }
  }

  // the calculation was written on another device or is gone: the typed text stays as a new description
  private drop(reason: unknown): CalculationChanged {
    this.store.writeSessionId(null);
    this.session = null;
    if (this.text.trim() !== "") this.persist();
    else this.emit();
    const message =
      typeof reason === "string"
        ? reason
        : reason instanceof ApiException && reason.code === "meal_session_confirmed"
          ? captureText.sessionConfirmed
          : captureText.sessionMissing;
    return new CalculationChanged(message);
  }

  private useSession(session: MealSession): void {
    this.pendingCreate = null;
    this.session = session;
    this.date = session.mealDate;
    this.purpose = captureText.purposeOf(session);
  }

  private requireSession(): MealSession {
    if (this.session === null) throw new Error(captureText.sessionMissing);
    return this.session;
  }

  private requireUnblocked(): void {
    if (this.blocked) throw new Error(captureText.blocked);
  }
}

function isGone(error: unknown): boolean {
  return error instanceof ApiException && (error.code === "meal_session_not_found" || error.code === "meal_session_confirmed");
}
