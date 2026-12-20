import { QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { capabilitiesQuery } from "../api/queries";
import { createQueryClient } from "../api/queryClient";
import { CaptureState, serverMeals } from "../lib/captureState";
import { VoiceCapture } from "../lib/voiceCapture";
import { UiRoot } from "../ui/UiRoot";
import { DiaryComposer } from "./DiaryComposer";

const date = "2026-11-21";
const olderDate = "2026-11-19";

function renderComposer(capture: CaptureState, supportsFreeText = true) {
  const client = createQueryClient();
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(Response.json({
    aiProvider: "Groq", supportsFreeText, supportsLabelPhotos: true, supportsSpeechTranscription: supportsFreeText,
  }))));
  const review = vi.fn();
  const quick = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <UiRoot>
        <DiaryComposer date={date} capture={capture} voice={new VoiceCapture(capture)} onOpenInput={vi.fn()} onReview={review} onQuickAction={quick} />
      </UiRoot>
    </QueryClientProvider>,
  );
  return { client, review, quick };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("submits from the diary on the displayed day and opens the existing review flow", async () => {
  const message = "Овсянка 150 г";
  const create = vi.fn<typeof serverMeals.create>().mockResolvedValue({
    id: "review",
    mealDate: date,
    purpose: "Diary",
    status: "ReadyForConfirmation",
    canConfirm: true,
    previewToken: "preview",
    messages: [message],
    clarificationQuestions: [],
    issues: [],
    dishes: [],
  });
  const capture = new CaptureState({ ...serverMeals, create });
  await capture.load();
  const { review } = renderComposer(capture);
  const field = await screen.findByRole("textbox", { name: "Что вы съели?" });
  fireEvent.change(field, { target: { value: message } });
  fireEvent.click(screen.getByRole("button", { name: "Разобрать описание" }));
  await waitFor(() => {
    expect(review).toHaveBeenCalledOnce();
  });
  expect(create).toHaveBeenCalledWith(message, date, "Diary", expect.any(String));
  expect(capture.session?.id).toBe("review");
});

test("a draft retains the date on which it began", async () => {
  const capture = new CaptureState();
  await capture.load();
  capture.open(olderDate);
  capture.setText("Гречка");
  renderComposer(capture);

  const field = await screen.findByRole("textbox", { name: "Что вы съели?" });
  const note = screen.getByTestId("diary-draft-date");
  expect(note.textContent).toBe("Запись за 19 ноября");
  expect(field.getAttribute("aria-describedby")).toBe(note.id);
  fireEvent.change(field, { target: { value: "Гречка 100 г" } });
  expect(capture.date).toBe(olderDate);
  expect(capture.text).toBe("Гречка 100 г");
});

test("barcode, label and saved dishes remain available without free-text recognition", async () => {
  const capture = new CaptureState();
  await capture.load();
  const { client, quick } = renderComposer(capture, false);
  await waitFor(() => {
    expect(client.getQueryData(capabilitiesQuery.queryKey)).toBeDefined();
  });
  expect(screen.queryByTestId("diary-description")).toBeNull();
  expect(screen.queryByTestId("input-voice")).toBeNull();
  for (const action of ["barcode", "label", "dishes"]) {
    fireEvent.click(screen.getByTestId(`diary-${action}`));
  }
  await waitFor(() => {
    expect(quick.mock.calls).toEqual([["barcode"], ["label"], ["dishes"]]);
  });
});
