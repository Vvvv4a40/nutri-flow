import type { ReactNode } from "react";
import { cx, toneClass, type Tone } from "./cx";

type Common = { children?: ReactNode; className?: string | undefined; testId?: string | undefined };

export function Title({ children, className, testId }: Common) {
  return (
    <h1 className={cx("nf-title", className)} data-testid={testId}>
      {children}
    </h1>
  );
}

// small: 19 instead of 20, as in empty states
export function Headline({ children, small = false, className }: Common & { small?: boolean }) {
  return <h2 className={cx("nf-headline", small && "nf-headline--small", className)}>{children}</h2>;
}

// strong: medium weight at 16, the Strong label of the android app
export function BodyText({ children, muted = false, strong = false, className, testId }: Common & { muted?: boolean; strong?: boolean }) {
  return (
    <p className={cx("nf-text", muted && "nf-text--muted", strong && "nf-text--strong", className)} data-testid={testId}>
      {children}
    </p>
  );
}

export function Caption({ children, tone, className, testId }: Common & { tone?: Tone | undefined }) {
  return (
    <p className={cx("nf-caption", tone !== undefined && toneClass(tone), className)} data-testid={testId}>
      {children}
    </p>
  );
}

// section heading in capitals; the capitals come from css so screen readers read the normal word.
// caption: the same look for a caption of a block, which does not start a section of the page
export function Overline({ children, caption = false, className }: Common & { caption?: boolean }) {
  return caption ? (
    <p className={cx("nf-overline", className)}>{children}</p>
  ) : (
    <h2 className={cx("nf-overline", className)}>{children}</h2>
  );
}

// progress is spoken through the live region of UiRoot, so the spinner itself stays silent
export function Spinner() {
  return <span className="nf-spinner" aria-hidden="true" />;
}

// a section heading over a list or card, with an optional summary on the right («3 записи · 1 240 ккал»)
export function SectionHeader({
  title,
  detail,
  detailTestId,
  className,
}: {
  title: string;
  detail?: string | undefined;
  detailTestId?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <div className={cx("nf-section-header", className)}>
      <Overline>{title}</Overline>
      {detail !== undefined && (
        <span className="nf-section-header__detail" data-testid={detailTestId}>
          {detail}
        </span>
      )}
    </div>
  );
}
