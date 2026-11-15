import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { productSearchQuery, type Product, type ProductSections } from "../api/catalog";

export type ProductSearch = {
  // what the field shows
  query: string;
  setQuery: (text: string) => void;
  // enter in the field and «Повторить поиск»: no pause. resolves when the same text is searched again; a new text
  // shows its results with the next render
  searchNow: () => Promise<void>;
  // null until the first answer
  results: readonly Product[] | null;
  // the own products in parts when the results answer an empty query, otherwise null
  sections: ProductSections | null;
  // the query the shown results answer; it lags behind the field while the next search waits
  resultsQuery: string;
  failed: boolean;
};

// the live search of the catalog (ProductSearch of the blazor client): results follow typing after a short pause instead
// of a search button. the query key names the text, so only the answer to the last one is shown and the request left
// behind is cancelled; the results of the previous text stay on screen until the next ones arrive
export function useProductSearch(delay = 250): ProductSearch {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");

  useEffect(() => {
    const text = query.trim();
    if (text === searched) return;
    const timer = setTimeout(() => {
      setSearched(text);
    }, delay);
    return () => {
      clearTimeout(timer);
    };
  }, [query, searched, delay]);

  // every text is asked again, not only the one the screen opened with: a text searched a moment ago may find a
  // product an estimate added since; its old answer is shown until the new one arrives
  const search = useQuery({ ...productSearchQuery(searched), placeholderData: keepPreviousData, staleTime: 0 });

  return {
    query,
    setQuery,
    searchNow: async () => {
      const text = query.trim();
      if (text === searched) await search.refetch();
      else setSearched(text);
    },
    results: search.data?.products ?? null,
    sections: search.data?.sections ?? null,
    resultsQuery: search.data?.query ?? "",
    failed: search.isError,
  };
}
