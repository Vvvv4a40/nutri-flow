import { useId, type ReactNode } from "react";
import { AppIcon, type AppIconKind } from "./AppIcon";
import { usePress, type PressHandler } from "./Buttons";
import { cx, toneClass, type Tone } from "./cx";
import { Headline } from "./Text";

type Common = { children?: ReactNode; testId?: string | undefined; className?: string | undefined };

export function Card({ children, label, testId, className }: Common & { label?: string | undefined }) {
  return (
    <section className={cx("nf-card", className)} data-testid={testId} aria-label={label}>
      {children}
    </section>
  );
}

// rows separated by hairlines inside one panel read as a single list
export function RowList({ children, testId, className }: Common) {
  return (
    <div className={cx("nf-panel nf-list", className)} data-testid={testId}>
      {children}
    </div>
  );
}

export function Row({
  title,
  subtitle,
  subtitleContent,
  trailing,
  trailingCaption,
  icon,
  description,
  hint,
  enabled = true,
  onClick,
  testId,
}: {
  title: string;
  subtitle?: string | undefined;
  subtitleContent?: ReactNode;
  trailing?: string | undefined;
  trailingCaption?: string | undefined;
  icon?: AppIconKind | undefined;
  // what a screen reader says for the whole row, with nutrition in words
  description: string;
  hint?: string | undefined;
  enabled?: boolean;
  onClick?: PressHandler | undefined;
  testId?: string | undefined;
}) {
  const press = usePress(enabled ? onClick : undefined);
  // voice control finds a row by its visible title, so the spoken name always starts with it
  const accessibleName = description.toLocaleLowerCase("ru-RU").startsWith(title.toLocaleLowerCase("ru-RU"))
    ? description
    : `${title}, ${description}`;
  return (
    <button
      type="button"
      className={cx("nf-row", icon === undefined && "nf-row--plain")}
      aria-label={accessibleName}
      aria-description={hint}
      disabled={!enabled}
      data-testid={testId}
      onClick={press}
    >
      {icon !== undefined && <IconTile icon={icon} />}
      <span className="nf-row__text">
        <span className="nf-row__title">{title}</span>
        {subtitleContent !== undefined ? (
          <span className="nf-row__subtitle">{subtitleContent}</span>
        ) : (
          subtitle !== undefined && subtitle !== "" && <span className="nf-row__subtitle">{subtitle}</span>
        )}
      </span>
      {trailing !== undefined || trailingCaption !== undefined ? (
        <span className="nf-row__end">
          {trailing !== undefined && <span className="nf-row__value">{trailing}</span>}
          {trailingCaption !== undefined && <span className="nf-row__value-caption">{trailingCaption}</span>}
        </span>
      ) : (
        <AppIcon kind="next" size={18} className="nf-row__chevron" />
      )}
    </button>
  );
}

// large: 56 instead of 40, as in empty states
export function IconTile({ icon, tone = "accent", large = false }: { icon: AppIconKind; tone?: Tone; large?: boolean }) {
  return (
    <span className={cx("nf-icon-tile", large && "nf-icon-tile--large", toneClass(tone))} aria-hidden="true">
      <AppIcon kind={icon} size={large ? 31 : 22} />
    </span>
  );
}

// spokenText: words for screen readers when the badge uses a symbol, «≈ оценка» would be read as «примерно равно оценка»
export function Badge({ text, spokenText, tone = "muted" }: { text: string; spokenText?: string | undefined; tone?: Tone }) {
  return spokenText === undefined ? (
    <span className={cx("nf-badge", toneClass(tone))}>{text}</span>
  ) : (
    <span className={cx("nf-badge", toneClass(tone))}>
      <span aria-hidden="true">{text}</span>
      <span className="nf-visually-hidden">{spokenText}</span>
    </span>
  );
}

// exact and verified data carry no badge; an estimate never passes for exact data
export function QualityBadge({ quality }: { quality: string | null | undefined }) {
  switch (quality) {
    case "Exact":
    case "Verified":
      return null;
    case "Estimated":
      return <Badge text="≈ оценка" spokenText="оценочные данные" tone="warning" />;
    default:
      return <Badge text="не проверено" tone="muted" />;
  }
}

// svg percentages instead of a style width: the csp of the app forbids inline styles
export function ProgressBar({ value, maximum, tone = "accent" }: { value: number; maximum?: number | null | undefined; tone?: Tone }) {
  const fraction = maximum !== undefined && maximum !== null && maximum > 0 ? Math.min(Math.max(value / maximum, 0), 1) : 0;
  return (
    <svg className={cx("nf-progress", toneClass(tone))} width="100%" height="6" aria-hidden="true" focusable="false">
      <rect className="nf-progress__track" width="100%" height="6" rx="3" />
      {fraction > 0 && <rect className="nf-progress__fill" width={`${String(Math.round(fraction * 10000) / 100)}%`} height="6" rx="3" />}
    </svg>
  );
}

// details on demand; the expanded state is announced through aria-expanded. a form that has to open the details
// itself, for example to show an error in a hidden field, controls expanded
export function Expander({
  title,
  children,
  expanded,
  onExpandedChange,
  testId,
  className,
}: Common & { title: string; expanded: boolean; onExpandedChange: (expanded: boolean) => void }) {
  const id = useId();
  return (
    <div className={cx("nf-expander", className)}>
      <button
        type="button"
        className="nf-expander__toggle"
        aria-expanded={expanded ? "true" : "false"}
        aria-controls={id}
        data-testid={testId}
        onClick={() => {
          onExpandedChange(!expanded);
        }}
      >
        <span>{title}</span>
        <AppIcon kind="expand" size={18} className={cx("nf-expander__chevron", expanded && "nf-expander__chevron--open")} />
      </button>
      <div id={id} className="nf-expander__content" hidden={!expanded}>
        {expanded && children}
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  message,
  action,
  testId,
}: {
  icon: AppIconKind;
  title: string;
  message: string;
  action?: ReactNode;
  testId?: string | undefined;
}) {
  return (
    <Card className="nf-empty" testId={testId}>
      <IconTile icon={icon} large />
      <Headline small className="nf-empty__title">
        {title}
      </Headline>
      <p className="nf-caption nf-empty__message">{message}</p>
      {action !== undefined && <div className="nf-empty__action">{action}</div>}
    </Card>
  );
}

// a tinted note with an icon for things the user should know before going on (Notice in MainPage.xaml.cs)
export function Notice({
  children,
  action,
  icon = "warning",
  tone = "warning",
  testId,
  className,
}: Common & { action?: ReactNode; icon?: AppIconKind; tone?: Tone }) {
  return (
    <div className={cx("nf-notice", toneClass(tone), className)} data-testid={testId}>
      <AppIcon kind={icon} size={22} className="nf-notice__icon" />
      <div className="nf-notice__body">
        <p className="nf-text">{children}</p>
        {action !== undefined && <div className="nf-notice__action">{action}</div>}
      </div>
    </div>
  );
}
