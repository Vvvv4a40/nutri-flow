import { useEffect, useRef } from "react";
import { AppIcon } from "../components/AppIcon";
import type { DialogButtonRole, DialogRequest } from "./dialogs";
import { useBackLayer } from "./useBackLayer";
import { useEmitter, useUi } from "./uiContext";

export function DialogHost() {
  const { dialogs } = useUi();
  useEmitter(dialogs);
  const request = dialogs.current;
  return request === null ? null : <DialogView key={request.id} request={request} />;
}

const roleClass: Record<DialogButtonRole, string | undefined> = {
  default: undefined,
  primary: "nf-dialog__button--primary",
  destructive: "nf-dialog__button--destructive",
};

// a native modal dialog: focus stays inside and the page behind is inert; escape becomes the cancel button,
// and a tap on the dimmed page cancels an action sheet as it does on android
function DialogView({ request }: { request: DialogRequest }) {
  const { dialogs } = useUi();
  const element = useRef<HTMLDialogElement>(null);

  // closing it before react removes it lets the browser return the focus to the control that opened it
  const answer = (value: string | null) => {
    if (element.current?.open === true) element.current.close();
    dialogs.resolve(request, value);
  };

  // the system back answers with cancel even while the action that asked is still running
  useBackLayer(
    true,
    () => {
      answer(null);
    },
    { closesWhileBusy: true },
  );

  useEffect(() => {
    const dialog = element.current;
    if (dialog === null || dialog.open) return;
    dialog.showModal();
  }, []);

  const onCancel = (event: React.SyntheticEvent) => {
    event.preventDefault();
    answer(null);
  };

  const onClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (!request.sheet || event.target !== event.currentTarget) return;
    if (isOutside(event.currentTarget.getBoundingClientRect(), event)) answer(null);
  };

  const cancelButton = (sheet: boolean) => (
    <button
      type="button"
      className={sheet ? "nf-dialog__button nf-dialog__button--cancel" : "nf-dialog__button"}
      onClick={() => {
        answer(null);
      }}
    >
      {request.cancel}
    </button>
  );

  return (
    <dialog
      ref={element}
      className={request.sheet ? "nf-dialog nf-dialog--sheet" : "nf-dialog"}
      aria-labelledby="nf-dialog-title"
      aria-describedby={request.message === null ? undefined : "nf-dialog-message"}
      data-testid={request.sheet ? "action-sheet" : "dialog"}
      onCancel={onCancel}
      onClick={onClick}
    >
      <h2 id="nf-dialog-title" className="nf-dialog__title">
        {request.title}
      </h2>
      {request.message !== null && (
        <p id="nf-dialog-message" className="nf-text nf-dialog__message">
          {request.message}
        </p>
      )}
      <div className="nf-dialog__actions">
        {/* the safe answer comes first, so the modal focus lands on it */}
        {!request.sheet && cancelButton(false)}
        {request.buttons.map(button => (
          <button
            key={button.key ?? button.text}
            type="button"
            className={["nf-dialog__button", roleClass[button.role]].filter(Boolean).join(" ")}
            aria-current={button.current === true ? "true" : undefined}
            onClick={() => {
              answer(button.key ?? button.text);
            }}
          >
            {button.text}
            {button.current === true && <AppIcon kind="check" size={18} className="nf-dialog__current" />}
          </button>
        ))}
        {request.sheet && cancelButton(true)}
      </div>
    </dialog>
  );
}

// the backdrop belongs to the dialog element, so a tap on it arrives as a click on the dialog outside its box
export function isOutside(box: DOMRect, event: { clientX: number; clientY: number }): boolean {
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
}
