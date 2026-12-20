import type { ReactNode } from "react";
import { cx } from "./cx";

export type AppIconKind =
  | "diary"
  | "calendar"
  | "label"
  | "products"
  | "dishes"
  | "settings"
  | "previous"
  | "next"
  | "target"
  | "more"
  | "microphone"
  | "stop"
  | "plus"
  | "search"
  | "camera"
  | "barcode"
  | "edit"
  | "expand"
  | "warning"
  | "check"
  | "refresh"
  | "key"
  | "archive"
  | "user"
  | "sparkle";

const dot = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />;

const shapes: Record<AppIconKind, ReactNode> = {
  calendar: <><rect x="4" y="5.5" width="16" height="14.5" rx="3" /><path d="M4 10H20M8.5 3.5V7.5M15.5 3.5V7.5" /></>,
  label: <path d="M4 8V6A2 2 0 0 1 6 4H8M16 4H18A2 2 0 0 1 20 6V8M20 16V18A2 2 0 0 1 18 20H16M8 20H6A2 2 0 0 1 4 18V16M8.5 9.5H15.5M8.5 12H15.5M8.5 14.5H12.5" />,
  diary: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="3" />
      <path d="M9 2V6M15 2V6M9 11H15M9 15H13" />
    </>
  ),
  products: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="3" />
      <path d="M4 10H20M9 5V20M15 5V20" />
    </>
  ),
  dishes: <path d="M3 12H21M4 13L7 19H17L20 13M8 8L9 4M12 8L13 3M16 8L17 4" />,
  settings: (
    <>
      <path d="M4 7H20M4 17H20" />
      {dot(10, 7, 3)}
      {dot(15, 17, 3)}
    </>
  ),
  previous: <path d="M15 5L8 12L15 19" />,
  next: <path d="M9 5L16 12L9 19" />,
  expand: <path d="M5 9L12 16L19 9" />,
  target: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      {dot(12, 12, 2)}
    </>
  ),
  more: (
    <>
      {dot(5, 12, 2)}
      {dot(12, 12, 2)}
      {dot(19, 12, 2)}
    </>
  ),
  microphone: (
    <>
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M6 10V12C6 15.3 8.7 18 12 18C15.3 18 18 15.3 18 12V10M12 18V22M8 22H16" />
    </>
  ),
  stop: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" />,
  plus: <path d="M12 5V19M5 12H19" />,
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15 15L20 20" />
    </>
  ),
  camera: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="3" />
      <path d="M8 7L9.5 4H14.5L16 7" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  barcode: <path d="M4 5V19M7 5V19M11 5V19M14 5V19M17 5V19M20 5V19" />,
  edit: <path d="M5 19L6 15L16 5L19 8L9 18L5 19M14 7L17 10" />,
  warning: (
    <>
      <path d="M12 3L21 20H3Z M12 9V14" />
      {dot(12, 17, 1)}
    </>
  ),
  check: <path d="M5 12.5L10 17L19 7" />,
  refresh: <path d="M18.93 8A8 8 0 1 0 16 18.93M19 3V8H14" />,
  key: (
    <>
      <circle cx="7" cy="13" r="4" />
      <path d="M11 13H21M17 13V17M20 13V16" />
    </>
  ),
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1.5" />
      <rect x="5" y="9" width="14" height="11" rx="2" />
      <path d="M10 13H14" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="7" r="4" />
      <path d="M4 21C4 16.5 7.6 14 12 14C16.4 14 20 16.5 20 21" />
    </>
  ),
  sparkle: (
    <>
      <path
        d="M11 3C11.6 7.8 13.2 9.4 18 10C13.2 10.6 11.6 12.2 11 17C10.4 12.2 8.8 10.6 4 10C8.8 9.4 10.4 7.8 11 3Z"
        fill="currentColor"
        stroke="none"
      />
      {dot(19, 17, 2)}
    </>
  ),
};

// line icons of the android app (AppIcon.cs) on the same 24 × 24 grid; colour comes from currentColor
export function AppIcon({ kind, size = 24, className }: { kind: AppIconKind; size?: number; className?: string | undefined }) {
  return (
    <svg
      className={cx("nf-icon", className)}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      fill="none"
      stroke="currentColor"
      strokeWidth={kind === "plus" || kind === "check" ? "2.2" : "1.8"}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes[kind]}
    </svg>
  );
}

export const appIconKinds = Object.keys(shapes) as AppIconKind[];
