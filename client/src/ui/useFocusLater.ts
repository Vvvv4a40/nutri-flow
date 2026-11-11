import { useEffect, useReducer, useRef } from "react";

// focus for an element that appears or stays only after the next render, for example the weight field of a chosen
// ingredient or the search field once the button that had the focus is gone with its row
// after: an announcement, made once the focus moved, or the move would cut it off
export function useFocusLater(): (find: () => HTMLElement | null | undefined, after?: () => void) => void {
  const target = useRef<{ find: () => HTMLElement | null | undefined; after: (() => void) | undefined } | null>(null);
  const [, rerender] = useReducer((version: number) => version + 1, 0);

  useEffect(() => {
    const pending = target.current;
    if (pending === null) return;
    target.current = null;
    pending.find()?.focus();
    pending.after?.();
  });

  return (find, after) => {
    target.current = { find, after };
    rerender();
  };
}
