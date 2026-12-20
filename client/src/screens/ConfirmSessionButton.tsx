import type { ConfirmResult } from "../api/meals";
import { ActionButton } from "../components/Buttons";
import type { CaptureState } from "../lib/captureState";
import * as captureText from "../lib/captureText";
import { useEmitter, useRunner } from "../ui/uiContext";

// the pinned confirmation of the calculation in the action bar of the shell
export function ConfirmSessionButton({
  capture,
  onConfirmed,
  enabled = true,
}: {
  capture: CaptureState;
  enabled?: boolean;
  // the written calculation left the screen: the host shows the diary
  onConfirmed: (result: ConfirmResult) => Promise<void> | void;
}) {
  const runner = useRunner();
  useEmitter(capture);
  const session = capture.session;
  if (session === null) return null;

  const confirm = () =>
    runner.run(async () => {
      capture.requireSaved();
      if (
        capture.text.trim() !== "" &&
        !(await runner.confirm(
          captureText.confirmWithoutText(capture.session),
          "Набранное уточнение ещё не отправлено и не входит в этот расчёт. После подтверждения оно будет удалено.",
          captureText.confirmText(capture.session),
          "Вернуться",
        ))
      ) {
        return;
      }

      const result = await capture.confirm();
      if (result.session.status === "Confirmed") {
        await onConfirmed(result);
      } else {
        await runner.alert(
          "Проверьте расчёт",
          result.outcome === "StalePreview"
            ? "Расчёт изменился, пока был открыт. Проверьте новые значения и подтвердите ещё раз."
            : "Перед подтверждением нужны уточнения. Проверьте обновлённый расчёт.",
          "Понятно",
        );
      }
    });

  return (
    <ActionButton
      text={captureText.confirmText(session)}
      enabled={enabled && session.canConfirm}
      className="nf-button--large"
      testId="draft-confirm"
      onClick={confirm}
    />
  );
}
