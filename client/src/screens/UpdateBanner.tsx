import { ActionButton } from "../components/Buttons";
import type { CaptureState } from "../lib/captureState";
import type { AppUpdates } from "../platform/appUpdates";
import { useEmitter, useRunner } from "../ui/uiContext";

const progressKey = "app-update";

// lives in the shell, so an open form covers it until the form is closed; the live region exists before its text
export function UpdateBanner({ updates, capture, enabled = true }: { updates: AppUpdates; capture: CaptureState; enabled?: boolean }) {
  const runner = useRunner();
  useEmitter(updates);

  const apply = () =>
    runner.run(async () => {
      runner.showProgress(progressKey, "Обновляю…");
      // the typed text is on the device before the restart; if it cannot be saved the old version keeps running.
      // before the saved input is read this page has not changed it, and writing now would erase it
      if (capture.loaded) capture.retrySave();
      await updates.apply();
    });

  return (
    <div className="nf-update" role="status" data-testid="update-status">
      {updates.updateAvailable && (
        <>
          <p className="nf-text nf-update__text">Доступна новая версия</p>
          <ActionButton text="Обновить" progressKey={progressKey} testId="update-apply" enabled={enabled} onClick={apply} />
        </>
      )}
    </div>
  );
}
