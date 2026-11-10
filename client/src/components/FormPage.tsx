import { useEffect, useId, useRef, type ReactNode } from "react";
import { enterLayer, leaveLayer } from "../ui/layers";
import { useBackLayer } from "../ui/useBackLayer";
import { useRunner, useUi } from "../ui/uiContext";
import { IconButton } from "./Buttons";
import { cx } from "./cx";
import { Spinner } from "./Text";

// a secondary screen over the shell: back in the header, fields in a column, the main action pinned in the footer.
// no aria-modal: the page under it is inert already, and webkit would hide the progress live region from voiceover.
// the owner removes the form from its markup in onClose; back from the phone or the browser arrives the same way
export function FormPage({
  title,
  children,
  footer,
  onClose,
  canLeave,
  testId,
}: {
  title: string;
  children?: ReactNode;
  footer?: ReactNode;
  onClose: () => Promise<void> | void;
  // asked before back, escape or the back control close the form; false keeps it, for example with unsaved work
  canLeave?: (() => Promise<boolean>) | undefined;
  testId?: string | undefined;
}) {
  const runner = useRunner();
  const { back } = useUi();
  const titleId = useId();
  const form = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useBackLayer(true, onClose, { canLeave });

  useEffect(() => {
    enterLayer(titleId, form.current);
    heading.current?.focus({ preventScroll: true });
    return () => {
      leaveLayer(titleId);
    };
  }, [titleId]);

  const close = () => {
    if (!runner.isBusy) back.back();
  };

  return (
    <div
      ref={form}
      className={cx("nf-form", footer === undefined && "nf-form--no-footer")}
      role="dialog"
      aria-labelledby={titleId}
      data-testid={testId}
      // escape closes the form like back on the phone; keys inside a dialog never reach it, the dialog is not its child
      onKeyDown={event => {
        if (event.key === "Escape") close();
      }}
    >
      <header className="nf-form__header">
        <IconButton icon="previous" description="Назад" className="nf-form__back" testId="form-back" onClick={close} />
        <h1 id={titleId} ref={heading} className="nf-form__title" tabIndex={-1}>
          {title}
        </h1>
        {runner.showsActivity && <Spinner />}
      </header>
      <div className="nf-form__fields">{children}</div>
      {footer !== undefined && <div className="nf-form__footer">{footer}</div>}
    </div>
  );
}
