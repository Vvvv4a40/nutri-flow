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
  readonly isDark: boolean;
}

export const defaultId = "terracotta";

function palette(value: Omit<ThemePalette, "isDark">): ThemePalette {
  return { ...value, isDark: luminance(value.background) < 0.179 };
}

export const all = [
  palette({
    id: "indigo", name: "Индиго и янтарь", swatchBase: "#3D348B", swatchAccent: "#F7B801",
    background: "#2F2873", surface: "#3D348B", surfaceRaised: "#4B42A3", surfacePressed: "#564D97", stroke: "#504894",
    textPrimary: "#FFF8E8", muted: "#D2CCF2", subtle: "#C6C0EA", highlight: "#F7B801",
    accent: "#F7B801", accentFill: "#F7B801", accentPressed: "#D59F0F", accentSoft: "#594876", onAccent: "#231D57", fieldStroke: "#A19AD6",
    protein: "#8FD3F4", fat: "#FF9E7A", carbs: "#F5A8D8", success: "#95D5AE", warning: "#F1BD6E", danger: "#F5B9C4",
    navBackground: "#F7B801", navForeground: "#4A3F8C", navPressed: "#EBB00B", navSelected: "#2F2873", navSelectedIcon: "#F7B801", navSelectedText: "#231D57",
    fabBackground: "#2F2873", fabForeground: "#F7B801", fabPressed: "#4F3F61", dateBackground: "#F7B801", dateForeground: "#231D57", datePressed: "#D9A20D",
  }),
  palette({
    id: "orange", name: "Оранж и бирюза", swatchBase: "#F4A261", swatchAccent: "#2A9D8F",
    background: "#F4A261", surface: "#F8B983", surfaceRaised: "#FBD0A8", surfacePressed: "#DDA372", stroke: "#E3A876",
    textPrimary: "#261204", muted: "#5A3110", subtle: "#653B18", highlight: "#0B4A43",
    accent: "#0B4A43", accentFill: "#2A9D8F", accentPressed: "#258C7F", accentSoft: "#CBB386", onAccent: "#021714", fieldStroke: "#7F5633",
    protein: "#1D4E89", fat: "#5E3A00", carbs: "#0F6B5E", success: "#1C4C31", warning: "#653C00", danger: "#7F1E2F",
    navBackground: "#2A9D8F", navForeground: "#04221E", navPressed: "#279487", navSelected: "#F4A261", navSelectedIcon: "#261204", navSelectedText: "#021714",
    fabBackground: "#F4A261", fabForeground: "#0B4A43", fabPressed: "#CF945C", dateBackground: "#2A9D8F", dateForeground: "#021714", datePressed: "#258C7F",
  }),
  palette({
    id: "sand", name: "Песок и графит", swatchBase: "#E9C46A", swatchAccent: "#264653",
    background: "#E9C46A", surface: "#F2D58E", surfaceRaised: "#F8E5B5", surfacePressed: "#D2BC81", stroke: "#DCC485",
    textPrimary: "#1A2F38", muted: "#3A505A", subtle: "#41555C", highlight: "#264653",
    accent: "#264653", accentFill: "#264653", accentPressed: "#476064", accentSoft: "#C5B681", onAccent: "#F6E7BF", fieldStroke: "#626F6D",
    protein: "#2A6F97", fat: "#9A4A12", carbs: "#1C7468", success: "#225A39", warning: "#744500", danger: "#922335",
    navBackground: "#264653", navForeground: "#E9D7A6", navPressed: "#455D60", navSelected: "#E9C46A", navSelectedIcon: "#264653", navSelectedText: "#F6E7BF",
    fabBackground: "#E9C46A", fabForeground: "#264653", fabPressed: "#CAB066", dateBackground: "#264653", dateForeground: "#F6E7BF", datePressed: "#435D62",
  }),
  palette({
    id: "terracotta", name: "Терракота и лён", swatchBase: "#EDE2D1", swatchAccent: "#A2461F",
    background: "#EDE2D1", surface: "#F6EEE2", surfaceRaised: "#E3D5C0", surfacePressed: "#D4CBC0", stroke: "#E2DACE",
    textPrimary: "#2D211B", muted: "#65574B", subtle: "#685A4E", highlight: "#963F1B",
    accent: "#963F1B", accentFill: "#A2461F", accentPressed: "#AF603E", accentSoft: "#E5CCBB", onAccent: "#FFFFFF", fieldStroke: "#827466",
    protein: "#3F6286", fat: "#946C1C", carbs: "#6E5A8E", success: "#276842", warning: "#865000", danger: "#A8283E",
    navBackground: "#A2461F", navForeground: "#F6E3D3", navPressed: "#A64E28", navSelected: "#EDE2D1", navSelectedIcon: "#963F1B", navSelectedText: "#FFF7EE",
    fabBackground: "#EDE2D1", fabForeground: "#963F1B", fabPressed: "#DFC8B4", dateBackground: "#A2461F", dateForeground: "#FFF7EE", datePressed: "#AD5B38",
  }),
  palette({
    id: "mandarin", name: "Мандарин и слива", swatchBase: "#FB8B24", swatchAccent: "#5F0F40",
    background: "#FB8B24", surface: "#FDA650", surfaceRaised: "#FFC487", surfacePressed: "#E29149", stroke: "#E8964A",
    textPrimary: "#2A0518", muted: "#4A1A33", subtle: "#5F2B36", highlight: "#5F0F40",
    accent: "#5F0F40", accentFill: "#5F0F40", accentPressed: "#79355F", accentSoft: "#DA854C", onAccent: "#FFFFFF", fieldStroke: "#794649",
    protein: "#1F4E8C", fat: "#6B4300", carbs: "#0F5E46", success: "#19422B", warning: "#583400", danger: "#721B2A",
    navBackground: "#5F0F40", navForeground: "#F6C9A8", navPressed: "#772D51", navSelected: "#FB8B24", navSelectedIcon: "#5F0F40", navSelectedText: "#FFD9B8",
    fabBackground: "#FB8B24", fabForeground: "#5F0F40", fabPressed: "#E27728", dateBackground: "#5F0F40", dateForeground: "#FFE7D1", datePressed: "#752D54",
  }),
  palette({
    id: "taiga", name: "Тайга", swatchBase: "#17352A", swatchAccent: "#F2A33A",
    background: "#17352A", surface: "#1F4637", surfaceRaised: "#2A5644", surfacePressed: "#385B4D", stroke: "#345849",
    textPrimary: "#F1F5EC", muted: "#B9CDBF", subtle: "#B1C6B8", highlight: "#F7B95E",
    accent: "#F7B95E", accentFill: "#F2A33A", accentPressed: "#D28D31", accentSoft: "#455738", onAccent: "#2A1700", fieldStroke: "#88A595",
    protein: "#9CCFE6", fat: "#E3E08A", carbs: "#F48FA0", success: "#92D4AB", warning: "#F0BD6E", danger: "#F5B2BD",
    navBackground: "#F2A33A", navForeground: "#2C4A37", navPressed: "#ECA03A", navSelected: "#17352A", navSelectedIcon: "#F2A33A", navSelectedText: "#102A20",
    fabBackground: "#17352A", fabForeground: "#F2A33A", fabPressed: "#3A472D", dateBackground: "#F2A33A", dateForeground: "#102A20", datePressed: "#D29236",
  }),
  palette({
    id: "dark", name: "Тёмная", swatchBase: "#0F0F10", swatchAccent: "#F3F3F3",
    background: "#0F0F10", surface: "#19191B", surfaceRaised: "#252528", surfacePressed: "#2F2F31", stroke: "#2F2F31",
    textPrimary: "#F3F3F3", muted: "#A3A3A8", subtle: "#8D8D91", highlight: "#F3F3F3",
    accent: "#F3F3F3", accentFill: "#F3F3F3", accentPressed: "#CFCFCF", accentSoft: "#49494B", onAccent: "#0F0F10", fieldStroke: "#717175",
    protein: "#8DB3E2", fat: "#E2C17A", carbs: "#C9A6DA", success: "#8FD3A8", warning: "#F0B65E", danger: "#F0899A",
    navBackground: "#0F0F10", navForeground: "#A3A3A8", navPressed: "#272728", navSelected: "#2A2A2D", navSelectedIcon: "#F3F3F3", navSelectedText: "#F3F3F3",
    fabBackground: "#F3F3F3", fabForeground: "#0F0F10", fabPressed: "#CFCFCF", dateBackground: "#19191B", dateForeground: "#F3F3F3", datePressed: "#383839",
  }),
  palette({
    id: "light", name: "Светлая", swatchBase: "#FFFFFF", swatchAccent: "#111113",
    background: "#F5F5F6", surface: "#FFFFFF", surfaceRaised: "#ECECEE", surfacePressed: "#E0E0E0", stroke: "#E7E7E7",
    textPrimary: "#111113", muted: "#5E5E66", subtle: "#696971", highlight: "#111113",
    accent: "#111113", accentFill: "#111113", accentPressed: "#373739", accentSoft: "#CBCBCB", onAccent: "#FFFFFF", fieldStroke: "#84848B",
    protein: "#2F6FB0", fat: "#946500", carbs: "#8A4F9E", success: "#2C724A", warning: "#8A5200", danger: "#A8283E",
    navBackground: "#F5F5F6", navForeground: "#5E5E66", navPressed: "#DDDDDF", navSelected: "#E4E4E7", navSelectedIcon: "#111113", navSelectedText: "#111113",
    fabBackground: "#111113", fabForeground: "#FFFFFF", fabPressed: "#373739", dateBackground: "#FFFFFF", dateForeground: "#111113", datePressed: "#DEDEDE",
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
