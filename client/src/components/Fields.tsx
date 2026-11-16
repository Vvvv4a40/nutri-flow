import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { useUi } from "../ui/uiContext";
import { AppIcon } from "./AppIcon";
import { cx } from "./cx";

type FieldProps = {
  label?: string | undefined;
  // a spoken name for a field without a visible label, like the calories of the goal under their own heading
  accessibleLabel?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  number?: boolean;
  // only digits, like a barcode: the keyboard has no decimal separator
  digits?: boolean;
  // keys and model names: no capitals, spelling or masking help from the keyboard
  plain?: boolean;
  password?: boolean;
  // lets a password manager fill and save the value; everything else stays out of the browser's autofill
  autoComplete?: "username" | "current-password" | "new-password" | undefined;
  email?: boolean;
  hint?: string | undefined;
  error?: string | null | undefined;
  maxLength?: number | undefined;
  enterKeyHint?: "enter" | "done" | "go" | "next" | "previous" | "search" | "send" | undefined;
  // the main action of a one-field form, so enter on a hardware keyboard does what the footer button does
  onEnter?: (() => Promise<void> | void) | undefined;
  testId?: string | undefined;
  className?: string | undefined;
  ref?: Ref<HTMLInputElement>;
};

// a labelled text field; numbers take a comma or a dot and are parsed with tryParseNumber.
// an error stays under the field until the owner clears it, usually when the value changes
export function Field({
  label,
  accessibleLabel,
  value,
  onChange,
  placeholder,
  number = false,
  digits = false,
  plain = false,
  password = false,
  autoComplete,
  email = false,
  hint,
  error,
  maxLength,
  enterKeyHint,
  onEnter,
  testId,
  className,
  ref,
}: FieldProps) {
  const id = useId();
  const { runner } = useUi();
  const [revealed, setRevealed] = useState(false);
  const [enterCount, setEnterCount] = useState(0);
  const announcedEnter = useRef(0);

  // the focus stays on this field, so a screen reader would not hear an error that appears under it
  useEffect(() => {
    if (enterCount === announcedEnter.current) return;
    announcedEnter.current = enterCount;
    if (error) runner.announce(error);
  }, [enterCount, error, runner]);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || onEnter === undefined) return;
    void Promise.resolve(onEnter()).then(() => {
      setEnterCount(count => count + 1);
    });
  };

  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const describedBy = [error ? errorId : null, hint !== undefined ? hintId : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className={cx("nf-field", className)}>
      {password && label !== undefined ? (
        // a pasted key is checked by eye: one missing character only shows up later as a refused request
        <div className="nf-field__label-row">
          <label className="nf-field__label" htmlFor={id}>
            {label}
          </label>
          <button
            type="button"
            className="nf-field__reveal"
            aria-label={`${revealed ? "Скрыть" : "Показать"}: ${label}`}
            data-testid={testId === undefined ? undefined : `${testId}-reveal`}
            onClick={() => {
              setRevealed(shown => !shown);
            }}
          >
            {revealed ? "Скрыть" : "Показать"}
          </button>
        </div>
      ) : (
        label !== undefined && (
          <label className="nf-field__label" htmlFor={id}>
            {label}
          </label>
        )
      )}
      <input
        ref={ref}
        id={id}
        className="nf-field__input"
        type={password && !revealed ? "password" : "text"}
        value={value}
        placeholder={placeholder}
        inputMode={digits ? "numeric" : number ? "decimal" : email ? "email" : undefined}
        enterKeyHint={enterKeyHint}
        maxLength={maxLength}
        autoComplete={autoComplete ?? "off"}
        autoCapitalize={plain ? "off" : undefined}
        autoCorrect={plain ? "off" : undefined}
        spellCheck={number || digits || plain ? false : undefined}
        aria-label={accessibleLabel}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy}
        data-testid={testId}
        onChange={event => {
          onChange(event.target.value);
        }}
        onKeyDown={onKeyDown}
      />
      {error && (
        <p id={errorId} className="nf-field__error" data-testid={testId === undefined ? undefined : `${testId}-error`}>
          {error}
        </p>
      )}
      {hint !== undefined && (
        <p id={hintId} className="nf-caption">
          {hint}
        </p>
      )}
    </div>
  );
}

// a multiline field; an error stays under it until the owner clears it, as in Field
export function TextArea({
  label,
  accessibleLabel,
  value,
  onChange,
  placeholder,
  rows = 4,
  maxLength,
  error,
  enabled = true,
  testId,
  className,
  ref,
}: {
  label?: string | undefined;
  // a spoken name when the field has no visible label; the placeholder is used otherwise
  accessibleLabel?: string | undefined;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  rows?: number;
  maxLength?: number | undefined;
  error?: string | null | undefined;
  enabled?: boolean;
  testId?: string | undefined;
  className?: string | undefined;
  ref?: Ref<HTMLTextAreaElement>;
}) {
  const id = useId();
  return (
    <div className={cx("nf-field", className)}>
      {label !== undefined && (
        <label className="nf-field__label" htmlFor={id}>
          {label}
        </label>
      )}
      <textarea
        ref={ref}
        id={id}
        className="nf-field__input nf-field__input--multiline"
        rows={rows}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-label={label === undefined ? (accessibleLabel ?? placeholder) : undefined}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        disabled={!enabled}
        data-testid={testId}
        value={value}
        onChange={event => {
          onChange(event.target.value);
        }}
      />
      {error && (
        <p id={`${id}-error`} className="nf-field__error" data-testid={testId === undefined ? undefined : `${testId}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

export type PickerOption = { value: string; text: string };

export function PickerField({
  label,
  options,
  value,
  onChange,
  placeholder,
  testId,
  className,
}: {
  label?: string | undefined;
  options: readonly PickerOption[];
  value: string | null;
  onChange: (value: string) => void;
  placeholder?: string | undefined;
  testId?: string | undefined;
  className?: string | undefined;
}) {
  const id = useId();
  return (
    <div className={cx("nf-field", className)}>
      {label !== undefined && (
        <label className="nf-field__label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className="nf-picker">
        <select
          id={id}
          className="nf-field__input nf-picker__select"
          data-testid={testId}
          value={value ?? ""}
          onChange={event => {
            onChange(event.target.value);
          }}
        >
          {placeholder !== undefined ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : (
            // without it the browser would show the first option as chosen while nothing is
            value === null && <option value="" disabled hidden />
          )}
          {options.map(option => (
            <option key={option.value} value={option.value}>
              {option.text}
            </option>
          ))}
        </select>
        <AppIcon kind="expand" size={18} className="nf-picker__chevron" />
      </div>
    </div>
  );
}

// the whole row toggles, as tapping the label does on android; the name is the text, the hint is a description
export function SwitchRow({
  text,
  hint,
  checked,
  onChange,
  error,
  testId,
  className,
  ref,
}: {
  text: string;
  hint?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string | null | undefined;
  testId?: string | undefined;
  className?: string | undefined;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const describedBy = [hint !== undefined ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <label className={cx("nf-switch-row", className)}>
      <span className="nf-switch-row__text">
        <span id={`${id}-text`} className="nf-text">
          {text}
        </span>
        {hint !== undefined && (
          <span id={`${id}-hint`} className="nf-caption">
            {hint}
          </span>
        )}
        {error && (
          <span id={`${id}-error`} className="nf-field__error" data-testid={testId === undefined ? undefined : `${testId}-error`}>
            {error}
          </span>
        )}
      </span>
      <input
        ref={ref}
        type="checkbox"
        role="switch"
        className="nf-switch"
        checked={checked}
        data-testid={testId}
        aria-labelledby={`${id}-text`}
        aria-describedby={describedBy}
        aria-invalid={error ? "true" : undefined}
        onChange={event => {
          onChange(event.target.checked);
        }}
      />
    </label>
  );
}
