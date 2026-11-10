// joins the class names that are set, like the conditional class lists of the razor markup
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(" ");
}

// colour roles shared by tiles, badges, progress bars and dots; each maps to a css custom property of the theme
export type Tone = "accent" | "muted" | "success" | "warning" | "danger" | "protein" | "fat" | "carbs";

export const toneClass = (tone: Tone) => `nf-tone-${tone}`;
