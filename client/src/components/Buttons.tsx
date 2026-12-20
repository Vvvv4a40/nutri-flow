import { useRef, type ReactNode, type Ref } from "react";
import { useRunner } from "../ui/uiContext";
import { AppIcon, type AppIconKind } from "./AppIcon";
import { cx } from "./cx";

export type PressHandler = () => unknown;

// a second tap while the first action is still running would open the same form twice
export function usePress(onClick: PressHandler | undefined): () => void {
  const running = useRef(false);
  return () => {
    if (running.current || onClick === undefined) return;
    running.current = true;
    void Promise.resolve()
      .then(onClick)
      .finally(() => {
        running.current = false;
      });
  };
}

type Pressable = { onClick?: PressHandler | undefined; testId?: string | undefined; className?: string | undefined };

export function ActionButton({
  text,
  secondary = false,
  enabled = true,
  waiting = false,
  description,
  progressKey,
  onClick,
  testId,
  className,
  ref,
}: Pressable & {
  text: string;
  secondary?: boolean;
  enabled?: boolean;
  // the owner ignores taps while something runs; unlike disabled the button keeps the focus
  waiting?: boolean;
  // a longer spoken name; it has to start with the visible text, or voice control will not find the button
  description?: string | undefined;
  // runner.showProgress(key, text) replaces the text of the button with this key until the action ends
  progressKey?: string | undefined;
  ref?: Ref<HTMLButtonElement>;
}) {
  const runner = useRunner();
  const press = usePress(onClick);
  const shown =
    progressKey !== undefined && runner.progressKey === progressKey && runner.progressText !== null ? runner.progressText : text;
  return (
    <button
      ref={ref}
      type="button"
      className={cx("nf-button", secondary ? "nf-button--secondary" : "nf-button--primary", className)}
      disabled={!enabled}
      aria-disabled={waiting ? "true" : undefined}
      aria-label={shown === text ? description : undefined}
      data-testid={testId}
      onClick={press}
    >
      {shown}
    </button>
  );
}

export function GhostButton({
  text,
  danger = false,
  enabled = true,
  done = false,
  description,
  onClick,
  testId,
  className,
}: Pressable & {
  text: string;
  danger?: boolean;
  enabled?: boolean;
  // the action is done and cannot be repeated; unlike disabled the button keeps the focus
  done?: boolean;
  description?: string | undefined;
}) {
  const press = usePress(done ? undefined : onClick);
  return (
    <button
      type="button"
      className={cx("nf-button nf-button--ghost", danger && "nf-button--danger", done && "nf-button--done", className)}
      disabled={!enabled}
      aria-disabled={done ? "true" : undefined}
      aria-label={description}
      data-testid={testId}
      onClick={press}
    >
      {text}
    </button>
  );
}

export function IconButton({ icon, description, enabled = true, onClick, testId, className }: Pressable & {
  icon: AppIconKind;
  description: string;
  enabled?: boolean;
}) {
  const press = usePress(enabled ? onClick : undefined);
  return (
    <button
      type="button"
      className={cx("nf-icon-button", className)}
      aria-label={description}
      title={description}
      disabled={!enabled}
      data-testid={testId}
      onClick={press}
    >
      <AppIcon kind={icon} />
    </button>
  );
}

export function Chip({
  text,
  selected = false,
  description,
  onClick,
  testId,
}: Pressable & { text: string; selected?: boolean; description?: string | undefined }) {
  const press = usePress(onClick);
  return (
    <button
      type="button"
      className={cx("nf-chip", selected && "nf-chip--selected")}
      aria-pressed={selected ? "true" : "false"}
      aria-label={description}
      data-testid={testId}
      onClick={press}
    >
      {text}
    </button>
  );
}

export type SegmentedOption = { text: string; testId?: string };

// toggle buttons in a group, so tab reaches every option without the arrow-key contract of a radio group
export function Segmented({
  options,
  selected,
  onSelect,
  enabled = true,
  label,
}: {
  options: readonly SegmentedOption[];
  selected: number;
  onSelect: (index: number) => void;
  enabled?: boolean;
  label?: string | undefined;
}) {
  return (
    <div className="nf-segmented" role="group" aria-label={label}>
      {options.map((option, index) => {
        const active = index === selected;
        return (
          <button
            key={option.text}
            type="button"
            aria-pressed={active ? "true" : "false"}
            disabled={!enabled}
            className={cx("nf-segmented__option", active && "nf-segmented__option--active")}
            data-testid={option.testId}
            onClick={() => {
              onSelect(index);
            }}
          >
            {option.text}
          </button>
        );
      })}
    </div>
  );
}

// one pressable target with one spoken description over custom content, like Ui.Pressable on android
export function Pressable({
  children,
  description,
  hint,
  enabled = true,
  onClick,
  testId,
  className,
}: Pressable & { children?: ReactNode; description: string; hint?: string | undefined; enabled?: boolean }) {
  const press = usePress(onClick);
  return (
    <button
      type="button"
      className={cx("nf-pressable", className)}
      aria-label={description}
      aria-description={hint}
      data-testid={testId}
      disabled={!enabled}
      onClick={press}
    >
      {children}
    </button>
  );
}
