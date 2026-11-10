import { useEffect, useLayoutEffect, useRef } from "react";
import type { BackLayer } from "./backStack";
import { useUi } from "./uiContext";

// one browser history entry while the component is shown and active. back from the phone or the browser calls onBack;
// a layer that goes away for another reason (saved, closed by the app) gives its entry back on unmount
export function useBackLayer(
  active: boolean,
  onBack: () => Promise<void> | void,
  options: { closesWhileBusy?: boolean; canLeave?: (() => Promise<boolean>) | undefined; bottom?: boolean } = {},
): void {
  const { back } = useUi();
  const latest = useRef({ onBack, canLeave: options.canLeave });
  useLayoutEffect(() => {
    latest.current = { onBack, canLeave: options.canLeave };
  });
  const closesWhileBusy = options.closesWhileBusy ?? false;
  const bottom = options.bottom ?? false;

  useEffect(() => {
    if (!active) return;
    let layer: BackLayer | null = null;
    let closedByBack = false;
    let disposed = false;
    void back
      .push(
        () => {
          closedByBack = true;
          return latest.current.onBack();
        },
        {
          closesWhileBusy,
          bottom,
          canLeave: () => latest.current.canLeave?.() ?? Promise.resolve(true),
        },
      )
      .then(pushed => {
        layer = pushed;
        if (disposed && !closedByBack) void pushed.remove();
      });
    return () => {
      disposed = true;
      if (!closedByBack && layer !== null) void layer.remove();
    };
  }, [active, back, closesWhileBusy, bottom]);
}
