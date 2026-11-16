import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { CaptureState } from "../lib/captureState";
import { VoiceCapture } from "../lib/voiceCapture";
import { UiRoot } from "../ui/UiRoot";
import { CaptureScreen } from "./CaptureScreen";

function stubCapabilities(supportsFreeText: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({
          supportsFreeText,
          supportsSpeechTranscription: false,
          supportsLabelPhotos: false,
        }),
      ),
    ),
  );
}

function renderCapture() {
  const capture = new CaptureState();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <CaptureScreen capture={capture} voice={new VoiceCapture(capture)} date="2026-11-16" onOpenProducts={vi.fn()} onOpenDishes={vi.fn()} />
      </UiRoot>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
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
