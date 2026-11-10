import { useMemo } from "react";
import type { components } from "../api/schema";
import * as arcGeometry from "../lib/arcGeometry";
import * as nutritionText from "../lib/nutritionText";
import type { ThemePalette } from "../theme/palette";
import { cx } from "./cx";
import { Overline } from "./Text";

export type Nutrition = components["schemas"]["NutritionResponse"];

// macro colours only reach 3:1 on tinted surfaces, so they mark the values with dots and the numbers stay in the text
// colour. screen readers get the values in words from a hidden text: «Б · Ж · У» would be spelled out letter by letter
export function MacroLine({ protein, fat, carbs, className }: { protein: number; fat: number; carbs: number; className?: string }) {
  return (
    <span className={cx("nf-macros", className)}>
      <span className="nf-macro" aria-hidden="true">
        <span className="nf-macro__dot nf-tone-protein">●</span>
        {`\u00a0Б\u00a0${nutritionText.macroAmount(protein)}`}
      </span>
      <span className="nf-macro" aria-hidden="true">
        <span className="nf-macro__dot nf-tone-fat">●</span>
        {`\u00a0Ж\u00a0${nutritionText.macroAmount(fat)}`}
      </span>
      <span className="nf-macro" aria-hidden="true">
        <span className="nf-macro__dot nf-tone-carbs">●</span>
        {`\u00a0У\u00a0${nutritionText.macroAmount(carbs)}\u00a0г`}
      </span>
      <span className="nf-visually-hidden">{nutritionText.spokenMacros(protein, fat, carbs)}</span>
    </span>
  );
}

// calories, then the macro breakdown, as one block for summaries. estimated: an estimate never passes for exact data,
// «≈» before the number, as in the lists
export function NutritionBlock({
  value,
  caption,
  estimated = false,
  className,
}: {
  value?: Nutrition | null | undefined;
  caption?: string | undefined;
  estimated?: boolean;
  className?: string | undefined;
}) {
  return (
    <div className={cx("nf-nutrition", className)}>
      {caption !== undefined && <Overline caption>{caption}</Overline>}
      {value === null || value === undefined ? (
        <p className="nf-caption">КБЖУ пока неизвестны</p>
      ) : (
        <>
          <p className="nf-nutrition__calories">
            <span className="nf-nutrition__number" aria-hidden="true">
              {(estimated ? "≈ " : "") + nutritionText.kilocalories(value.calories)}
            </span>
            <span className="nf-nutrition__unit" aria-hidden="true">
              ккал
            </span>
            <span className="nf-visually-hidden">{`${nutritionText.amount(value.calories)} килокалорий`}</span>
          </p>
          <MacroLine protein={value.proteinGrams} fat={value.fatGrams} carbs={value.carbohydratesGrams} />
        </>
      )}
    </div>
  );
}

// the diary arc: the goal as a pale underlay split by macros, what was eaten over it in full colour; numbers live outside
export function NutritionArc({ consumed, goal, className }: { consumed: Nutrition; goal?: Nutrition | null; className?: string }) {
  const geometry = useMemo(() => arcGeometry.create(consumed, goal ?? null), [consumed, goal]);
  return (
    <svg
      className={cx("nf-arc", className)}
      viewBox={`0 0 ${String(arcGeometry.canvasWidth)} ${String(arcGeometry.canvasHeight)}`}
      aria-hidden="true"
      focusable="false"
      data-testid="diary-arcs"
    >
      {geometry.zones.length === 0 && (
        <path className="nf-arc__track" d={geometry.track.data} strokeWidth={geometry.strokeText} strokeLinecap="round" />
      )}
      {geometry.zoneCaps.map((cap, index) => (
        <circle key={`zone-cap-${String(index)}`} className={`nf-arc__zone-cap nf-tone-${cap.tone}`} cx={cap.xText} cy={cap.yText} r={cap.radiusText} />
      ))}
      {geometry.zones.map((path, index) => (
        <path key={`zone-${String(index)}`} className={`nf-arc__zone nf-tone-${path.tone}`} d={path.data} strokeWidth={geometry.strokeText} />
      ))}
      {geometry.fillCaps.map((cap, index) => (
        <circle key={`fill-cap-${String(index)}`} className={`nf-arc__cap nf-tone-${cap.tone}`} cx={cap.xText} cy={cap.yText} r={cap.radiusText} />
      ))}
      {geometry.fill.map((path, index) => (
        <path key={`fill-${String(index)}`} className={`nf-arc__fill nf-tone-${path.tone}`} d={path.data} strokeWidth={geometry.strokeText} />
      ))}
      {geometry.exceeded.map((path, index) => (
        <path key={`exceeded-${String(index)}`} className="nf-arc__exceeded" d={path.data} strokeWidth="3" strokeLinecap="round" />
      ))}
    </svg>
  );
}

// a circle split between the two colours of a theme pair; the selected one gets an outer ring (ThemeSwatch.cs on android)
export function ThemeSwatch({ theme, selected = false }: { theme: ThemePalette; selected?: boolean }) {
  return (
    <svg className={cx("nf-swatch", selected && "nf-swatch--selected")} width="56" height="56" viewBox="0 0 56 56" aria-hidden="true" focusable="false">
      <circle cx="28" cy="28" r="21" fill={theme.swatchBase} />
      <path d="M42.85 13.15 A21 21 0 0 1 13.15 42.85 Z" fill={theme.swatchAccent} />
      <circle cx="28" cy="28" r="21" fill="none" className="nf-swatch__edge" />
      {selected && <circle cx="28" cy="28" r="26" fill="none" className="nf-swatch__ring" />}
    </svg>
  );
}
