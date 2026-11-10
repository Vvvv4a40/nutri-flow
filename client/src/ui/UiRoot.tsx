import { useEffect, useState, type ReactNode } from "react";
import { DialogHost } from "./DialogHost";
import { setInputBlocked, watchKeyboard } from "./layers";
import { createUiServices, UiContext, useEmitter, type UiServices } from "./uiContext";

// the whole app lives inside it: the blocker of a running action, the live regions and the dialogs
export function UiRoot({ children, services }: { children: ReactNode; services?: UiServices }) {
  const [ui] = useState(() => services ?? createUiServices());
  useEmitter(ui.runner);
  const { runner, back } = ui;

  useEffect(() => {
    const onPopState = () => {
      void back.onPopState();
    };
    // ios safari applies :active only when the page listens to touches
    const onTouch = () => {};
    window.addEventListener("popstate", onPopState);
    document.addEventListener("touchstart", onTouch, { passive: true });
    const stopWatching = watchKeyboard(window);
    return () => {
      window.removeEventListener("popstate", onPopState);
      document.removeEventListener("touchstart", onTouch);
      stopWatching();
    };
  }, [back]);

  useEffect(() => {
    if (!runner.isBusy) return;
    setInputBlocked(true);
    return () => {
      setInputBlocked(false);
    };
  }, [runner.isBusy]);

  return (
    <UiContext value={ui}>
      {children}
      {/* blocks taps while an action runs instead of disabling controls, so nothing flickers */}
      {runner.isBusy && <div className="nf-blocker" aria-hidden="true" />}
      <div className="nf-visually-hidden" aria-live="polite" data-testid="progress-announcement">
        {runner.progressText}
      </div>
      {/* a fresh element per message, so the same error said twice is read twice */}
      <div className="nf-visually-hidden" aria-live="assertive" data-testid="announcement">
        {runner.announcement !== null && <span key={runner.announcementNumber}>{runner.announcement}</span>}
      </div>
      <DialogHost />
    </UiContext>
  );
}
