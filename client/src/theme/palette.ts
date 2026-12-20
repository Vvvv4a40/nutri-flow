export interface ThemePalette {
  readonly id: string;
  readonly name: string;
  readonly swatchBase: string;
  readonly swatchAccent: string;
  readonly background: string;
  readonly surface: string;
  readonly surfaceRaised: string;
  readonly surfacePressed: string;
  readonly stroke: string;
  readonly textPrimary: string;
  readonly muted: string;
  readonly subtle: string;
  readonly highlight: string;
  readonly accent: string;
  readonly accentFill: string;
  readonly accentPressed: string;
  readonly accentSoft: string;
  readonly onAccent: string;
  readonly fieldStroke: string;
  readonly protein: string;
  readonly fat: string;
  readonly carbs: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
  readonly navBackground: string;
  readonly navForeground: string;
  readonly navPressed: string;
  readonly navSelected: string;
  readonly navSelectedIcon: string;
  readonly navSelectedText: string;
  readonly fabBackground: string;
  readonly fabForeground: string;
  readonly fabPressed: string;
  readonly dateBackground: string;
  readonly dateForeground: string;
  readonly datePressed: string;
  // the wheel of the diary: the plan done in gold, the plate and the centre disk with their lit tops, the calorie line,
  // the top light on the ring and the colour of the shadows (already softened for a light background)
  readonly gold: string;
  readonly goldBright: string;
  readonly goldDeep: string;
  readonly wheelLine: string;
  readonly wheelPlate: string;
  readonly wheelPlateLit: string;
  readonly wheelDisk: string;
  readonly wheelDiskLit: string;
  readonly wheelSheen: string;
  readonly wheelShadow: string;
  readonly isDark: boolean;
}

export const defaultId = "dark";

function palette(value: Omit<ThemePalette, "isDark">): ThemePalette {
  return { ...value, isDark: luminance(value.background) < 0.179 };
}

// two themes: colour belongs to the nutrients, everything else is black, white and greys
export const all = [
  palette({
    id: "dark", name: "Тёмная", swatchBase: "#000000", swatchAccent: "#F5F5F7",
    background: "#000000", surface: "#111114", surfaceRaised: "#1C1C21", surfacePressed: "#26262C", stroke: "#1F1F24",
    textPrimary: "#F5F5F7", muted: "#A0A0AA", subtle: "#8E8E98", highlight: "#F5F5F7",
    accent: "#F5F5F7", accentFill: "#F5F5F7", accentPressed: "#CFCFD4", accentSoft: "#3A3A40", onAccent: "#000000", fieldStroke: "#6E6E78",
    protein: "#7B8CFF", fat: "#FFB347", carbs: "#FF6B9E", success: "#7FD6A3", warning: "#F2B866", danger: "#FF6A5E",
    navBackground: "#000000", navForeground: "#74747E", navPressed: "#1A1A1E", navSelected: "#000000", navSelectedIcon: "#FFFFFF", navSelectedText: "#FFFFFF",
    fabBackground: "#F5F5F7", fabForeground: "#000000", fabPressed: "#CFCFD4", dateBackground: "#111114", dateForeground: "#F5F5F7", datePressed: "#26262C",
    gold: "#F3D48A", goldBright: "#FFF1C2", goldDeep: "#B8842C",
    wheelLine: "#FFFFFF", wheelPlate: "#0B0B0F", wheelPlateLit: "#1F1F27", wheelDisk: "#121217", wheelDiskLit: "#26262F",
    wheelSheen: "#FFFFFF", wheelShadow: "#000000",
  }),
  palette({
    id: "light", name: "Светлая", swatchBase: "#F2F2F5", swatchAccent: "#0B0B0F",
    background: "#F2F2F5", surface: "#FFFFFF", surfaceRaised: "#E9E9EE", surfacePressed: "#DCDCE2", stroke: "#E3E3E8",
    textPrimary: "#0B0B0F", muted: "#5C5C66", subtle: "#686872", highlight: "#0B0B0F",
    accent: "#0B0B0F", accentFill: "#0B0B0F", accentPressed: "#2E2E34", accentSoft: "#CFCFD6", onAccent: "#FFFFFF", fieldStroke: "#7C7C86",
    protein: "#4353E0", fat: "#B5661A", carbs: "#C9306F", success: "#1F7A46", warning: "#8A5200", danger: "#C4283C",
    navBackground: "#F2F2F5", navForeground: "#6A6A74", navPressed: "#E1E1E6", navSelected: "#F2F2F5", navSelectedIcon: "#0B0B0F", navSelectedText: "#0B0B0F",
    fabBackground: "#0B0B0F", fabForeground: "#FFFFFF", fabPressed: "#2E2E34", dateBackground: "#FFFFFF", dateForeground: "#0B0B0F", datePressed: "#E1E1E6",
    gold: "#8A6212", goldBright: "#A8750F", goldDeep: "#5E410C",
    wheelLine: "#0B0B0F", wheelPlate: "#E9E9EF", wheelPlateLit: "#FFFFFF", wheelDisk: "#F4F4F8", wheelDiskLit: "#FFFFFF",
    wheelSheen: "#FFFFFF", wheelShadow: "#8C8CA0",
  }),
] as const;

export function find(id: string | null | undefined): ThemePalette {
  return all.find((theme) => theme.id === id) ?? all.find((theme) => theme.id === defaultId) ?? all[0];
}

export function cssVariables(theme: ThemePalette): Readonly<Record<string, string>> {
  return {
    "--background": theme.background,
    "--surface": theme.surface,
    "--surface-raised": theme.surfaceRaised,
    "--surface-pressed": theme.surfacePressed,
    "--stroke": theme.stroke,
    "--text-primary": theme.textPrimary,
    "--muted": theme.muted,
    "--subtle": theme.subtle,
    "--highlight": theme.highlight,
    "--accent": theme.accent,
    "--accent-fill": theme.accentFill,
    "--accent-pressed": theme.accentPressed,
    "--accent-soft": theme.accentSoft,
    "--on-accent": theme.onAccent,
    "--field-stroke": theme.fieldStroke,
    "--protein": theme.protein,
    "--fat": theme.fat,
    "--carbs": theme.carbs,
    "--success": theme.success,
    "--warning": theme.warning,
    "--danger": theme.danger,
    "--nav-background": theme.navBackground,
    "--nav-foreground": theme.navForeground,
    "--nav-pressed": theme.navPressed,
    "--nav-selected": theme.navSelected,
    "--nav-selected-icon": theme.navSelectedIcon,
    "--nav-selected-text": theme.navSelectedText,
    "--fab-background": theme.fabBackground,
    "--fab-foreground": theme.fabForeground,
    "--fab-pressed": theme.fabPressed,
    "--date-background": theme.dateBackground,
    "--date-foreground": theme.dateForeground,
    "--date-pressed": theme.datePressed,
    "--gold": theme.gold,
    "--gold-bright": theme.goldBright,
    "--gold-deep": theme.goldDeep,
    "--wheel-line": theme.wheelLine,
    "--wheel-plate": theme.wheelPlate,
    "--wheel-plate-lit": theme.wheelPlateLit,
    "--wheel-disk": theme.wheelDisk,
    "--wheel-disk-lit": theme.wheelDiskLit,
    "--wheel-sheen": theme.wheelSheen,
    "--wheel-shadow": theme.wheelShadow,
  };
}

export function luminance(hex: string): number {
  function channel(start: number): number {
    const value = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrast(first: string, second: string): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function blend(top: string, bottom: string, share: number): string {
  function mix(start: number): string {
    const topChannel = Number.parseInt(top.slice(start, start + 2), 16);
    const bottomChannel = Number.parseInt(bottom.slice(start, start + 2), 16);
    const value = topChannel * share + bottomChannel * (1 - share);
    const lower = Math.floor(value);
    // preserve the midpoint-to-even rounding of the c# contrast helper
    const rounded = value - lower === 0.5 ? (lower % 2 === 0 ? lower : lower + 1) : Math.round(value);
    return rounded.toString(16).padStart(2, "0").toUpperCase();
  }
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}
