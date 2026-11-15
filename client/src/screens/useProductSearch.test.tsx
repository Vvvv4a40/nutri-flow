import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import { useProductSearch } from "./useProductSearch";

const catalog = ["Гречка", "Творог"];

function product(name: string, id: number) {
  return {
    id,
    name,
    calories: 100,
    proteinGrams: 1,
    fatGrams: 1,
    carbohydratesGrams: 1,
    sourceKind: "ManualInput",
    dataQuality: "Exact",
    sourceName: "Ручной ввод пользователя",
    sourceReference: null,
    barcode: null,
    isPersonalVersion: false,
    addedByOtherUser: false,
    isHidden: false,
  };
}

// the catalog of the test answers by the start of the name, the way the server matches the words of a query;
// without a query the server lists the user's own products, here all of them as added ones
function stubCatalog() {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
      const query = url.searchParams.get("q") ?? "";
      requests.push(query);
      const found = catalog.filter(name => name.toLocaleLowerCase("ru-RU").startsWith(query.toLocaleLowerCase("ru-RU")));
      const products = found.map((name, index) => product(name, index + 1));
      return Promise.resolve(Response.json(url.pathname.endsWith("/mine") ? { recent: [], added: products } : products));
    }),
  );
  return requests;
}

function render(delay: number) {
  const client = createQueryClient();
  return renderHook(() => useProductSearch(delay), {
    wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useProductSearch", () => {
  test("only the answer to the last query is shown, typing in between sends nothing", async () => {
    const requests = stubCatalog();
    const { result } = render(30);
    await waitFor(() => {
      expect(result.current.results).toHaveLength(2);
    });

    act(() => {
      result.current.setQuery("гре");
    });
    act(() => {
      result.current.setQuery("тво");
    });
    // the results of the empty query stay on screen while the next search waits
    expect(result.current.resultsQuery).toBe("");

    await waitFor(() => {
      expect(result.current.resultsQuery).toBe("тво");
    });
    expect(result.current.results?.map(found => found.name)).toEqual(["Творог"]);
    expect(requests).toEqual(["", "тво"]);
  });

  test("enter searches without the pause and a repeated search asks the server again", async () => {
    const requests = stubCatalog();
    const { result } = render(10_000);
    await waitFor(() => {
      expect(result.current.results).not.toBeNull();
    });

    act(() => {
      result.current.setQuery("  гре ");
    });
    await act(() => result.current.searchNow());
    await waitFor(() => {
      expect(result.current.resultsQuery).toBe("гре");
    });

    await act(() => result.current.searchNow());
    expect(requests).toEqual(["", "гре", "гре"]);
    expect(result.current.failed).toBe(false);
  });

  test("a text searched before is asked again: an estimate may have added the product since", async () => {
    const requests = stubCatalog();
    const { result } = render(10);
    await waitFor(() => {
      expect(result.current.results).not.toBeNull();
    });

    for (const text of ["тво", "", "тво"]) {
      act(() => {
        result.current.setQuery(text);
      });
      await waitFor(() => {
        expect(result.current.resultsQuery).toBe(text);
      });
    }

    await waitFor(() => {
      expect(requests).toEqual(["", "тво", "", "тво"]);
    });
  });

  test("a failed search is reported and a retry clears it", async () => {
    stubCatalog();
    const fetch = vi.mocked(globalThis.fetch);
    fetch.mockImplementationOnce(() => Promise.resolve(Response.json({ code: "bad_request", status: 400 }, { status: 400 })));
    const { result } = render(10);

    await waitFor(() => {
      expect(result.current.failed).toBe(true);
    });

    await act(() => result.current.searchNow());
    await waitFor(() => {
      expect(result.current.failed).toBe(false);
    });
    expect(result.current.results).toHaveLength(2);
  });
});
