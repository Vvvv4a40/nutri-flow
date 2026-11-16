import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { CaptureState } from "../lib/captureState";
import { UiRoot } from "../ui/UiRoot";
import { DishesScreen } from "./DishesScreen";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDishes(supportsFreeText: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(input => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/capabilities") return Promise.resolve(Response.json({ supportsFreeText, supportsSpeechTranscription: false, supportsLabelPhotos: false }));
      if (url === "/api/saved-dishes") return Promise.resolve(Response.json([]));
      return Promise.resolve(new Response(null, { status: 404 }));
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <UiRoot>
        <DishesScreen capture={new CaptureState()} date="2026-11-16" onStarted={vi.fn()} onOpenInput={vi.fn()} />
      </UiRoot>
    </QueryClientProvider>,
  );
}

describe("DishesScreen without recognition", () => {
  test("does not offer to describe a dish when the description cannot be sent", async () => {
    renderDishes(false);

    await screen.findByTestId("dish-catalog-empty");
    await waitFor(() => {
      expect(screen.queryByTestId("dish-create-text")).toBeNull();
    });
    expect(screen.getByTestId("dish-create-manual")).toBeTruthy();
  });

  test("offers it when recognition is available", async () => {
    renderDishes(true);

    expect(await screen.findByTestId("dish-create-text")).toBeTruthy();
  });
});
