import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { MealSession } from "../api/meals";
import { CaptureState } from "../lib/captureState";
import { VoiceCapture } from "../lib/voiceCapture";
import type { SpeechPhase } from "../platform/speechCapture";
import { UiRoot } from "../ui/UiRoot";
import { CaptureScreen } from "./CaptureScreen";

const selectedDay = "2026-11-16";

class TestVoice extends VoiceCapture {
  setPhase(phase: SpeechPhase): void {
    this.phase = phase;
    this.emit();
  }
}

function stubCapabilities(supportsFreeText: boolean, supportsSpeechTranscription = false) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({
          supportsFreeText,
          supportsSpeechTranscription,
          supportsLabelPhotos: false,
        }),
      ),
    ),
  );
}

function renderCapture(capture = new CaptureState(), voice = new TestVoice(capture)) {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <CaptureScreen capture={capture} voice={voice} date={selectedDay} onOpenProducts={vi.fn()} onOpenDishes={vi.fn()} />
      </UiRoot>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
});

test.each([false, true])("applies the selected date after transcription when recognised=%s", async recognised => {
  stubCapabilities(true, true);
  const capture = new CaptureState();
  await capture.load();
  const originalDay = "2026-11-14";
  capture.open(originalDay);
  const append = capture.bindTranscript();
  const voice = new TestVoice(capture);
  voice.setPhase("transcribing");
  renderCapture(capture, voice);
  await screen.findByTestId("input-voice");
  expect(capture.date).toBe(originalDay);
  expect(screen.getByTestId("input-manual-product")).toHaveProperty("disabled", true);
  expect(screen.getByTestId("input-saved-dishes")).toHaveProperty("disabled", true);
  act(() => {
    voice.setPhase("idle");
    if (recognised) append("гречка 200 г");
  });
  expect(capture.date).toBe(recognised ? originalDay : selectedDay);
  expect(capture.text).toBe(recognised ? "гречка 200 г" : "");
  expect(screen.getByTestId("input-manual-product")).toHaveProperty("disabled", false);
});

test("keeps the dish builder closed until the microphone is idle", async () => {
  stubCapabilities(true, true);
  const capture = new CaptureState();
  await capture.load();
  capture.setPurpose("CreateDish");
  const voice = new TestVoice(capture);
  renderCapture(capture, voice);
  await screen.findByTestId("input-voice");
  act(() => { voice.setPhase("recording"); });
  expect(screen.getByTestId("input-manual-dish")).toHaveProperty("disabled", true);
  expect(screen.getByTestId("input-voice")).toHaveProperty("disabled", false);
  act(() => { voice.setPhase("idle"); });
  expect(screen.getByTestId("input-manual-dish")).toHaveProperty("disabled", false);
});

test.each([
  { purpose: "Diary", actions: ["review-row", "review-estimate"] },
  { purpose: "CreateDish", actions: ["draft-answer", "draft-issue-add-product", "draft-refresh"] },
] as const)("locks $purpose review actions while recording a clarification", async ({ purpose, actions }) => {
  stubCapabilities(true, true);
  const capture = new CaptureState();
  await capture.load();
  const session: MealSession = {
    id: "session-1",
    status: "NeedsClarification",
    mealDate: selectedDay,
    purpose,
    messages: ["Домашняя гранола"],
    previewToken: "preview",
    canConfirm: false,
    clarificationQuestions: ["Сколько граммов?"],
    issues: [{ code: "product_not_found", ingredientName: "Гранола", message: "Нет данных", dishName: "Гранола" }],
    dishes: [{
      name: "Гранола",
      finalWeightInGrams: null,
      finalWeightQuality: "Unknown",
      nutritionPer100Grams: null,
      nutritionPer100GramsQuality: null,
      totalNutrition: null,
      totalNutritionQuality: null,
      ingredients: [{
        productName: "Гранола",
        weightInGrams: null,
        weightQuality: "Unknown",
        removedWeightInGrams: 0,
        removedWeightQuality: "Exact",
        includedWeightInGrams: null,
        resolvedProduct: null,
        nutrition: null,
        alternativeCount: 0,
      }],
      portions: [],
    }],
  };
  capture.session = session;
  const voice = new TestVoice(capture);
  renderCapture(capture, voice);
  await screen.findByTestId("input-voice");
  act(() => { voice.setPhase("recording"); });
  for (const id of [...actions, "input-submit", "draft-restart"]) expect(screen.getByTestId(id)).toHaveProperty("disabled", true);
  expect(screen.getByTestId("input-voice")).toHaveProperty("disabled", false);
  act(() => { voice.setPhase("idle"); });
  for (const id of [...actions, "input-submit", "draft-restart"]) expect(screen.getByTestId(id)).toHaveProperty("disabled", false);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("CaptureScreen without recognition", () => {
  test("offers only the manual ways and hides the description field", async () => {
    stubCapabilities(false);
    renderCapture();

    await screen.findByTestId("input-ai-notice");
    expect(screen.queryByTestId("input-description")).toBeNull();
    expect(screen.queryByTestId("input-submit")).toBeNull();
    expect(screen.getByTestId("input-manual-product")).toBeTruthy();
    expect(screen.getByTestId("input-saved-dishes")).toBeTruthy();
  });

  test("keeps the description field when recognition is available", async () => {
    stubCapabilities(true);
    renderCapture();

    await waitFor(() => {
      expect(screen.getByTestId("input-submit")).toBeTruthy();
    });
    expect(screen.queryByTestId("input-ai-notice")).toBeNull();
    expect(screen.getByTestId("input-description")).toBeTruthy();
  });

  test("shows no field while the capabilities are still unknown, so it does not flash", () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => new Promise<Response>(() => {})));
    renderCapture();

    expect(screen.queryByTestId("input-description")).toBeNull();
    expect(screen.queryByTestId("input-submit")).toBeNull();
  });

  test("keeps a saved text visible so it can still be read and cleared", async () => {
    stubCapabilities(false);
    const capture = new CaptureState();
    capture.setText("гречка 200 г");
    render(
      <QueryClientProvider client={createQueryClient()}>
        <UiRoot>
          <CaptureScreen capture={capture} voice={new VoiceCapture(capture)} date="2026-11-16" onOpenProducts={vi.fn()} onOpenDishes={vi.fn()} />
        </UiRoot>
      </QueryClientProvider>,
    );

    await screen.findByTestId("input-ai-notice");
    expect(screen.getByTestId<HTMLTextAreaElement>("input-description").value).toBe("гречка 200 г");
  });
});
