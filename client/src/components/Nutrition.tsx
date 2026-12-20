import { useId, type ReactNode } from "react";
import type { components } from "../api/schema";
import * as wheelGeometry from "../lib/wheelGeometry";
import * as nutritionText from "../lib/nutritionText";
import type { ThemePalette } from "../theme/palette";
import { cx } from "./cx";
import { Overline } from "./Text";

export type Nutrition = components["schemas"]["NutritionResponse"];

export function MealNutrientRing({ nutrition }: { nutrition: Nutrition }) {
  const { center, ring, size } = wheelGeometry;
  const { sections } = wheelGeometry.create(nutrition, null);
  return (
    <svg className="nf-diary-row__ring" width="34" height="34" viewBox={`0 0 ${String(size)} ${String(size)}`} aria-hidden="true" focusable="false">
      <g fill="none" transform={`rotate(-90 ${String(center)} ${String(center)})`} strokeWidth={ring.stroke}>
        {sections.length === 0 && <circle cx={center} cy={center} r={ring.radius} className="nf-diary-row__ring-track" />}
        {sections.map(section => (
          <circle
            key={section.tone}
            cx={center}
            cy={center}
            r={ring.radius}
            stroke="currentColor"
            strokeDasharray={section.zone.dasharray}
            strokeDashoffset={section.zone.dashoffset}
            className={`nf-tone-${section.tone}`}
          />
        ))}
      </g>
    </svg>
  );
}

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

// the wheel of the diary: the ring of the nutrients split by the grams of the goal, the calorie line around it and the
// centre with the number. the geometry comes ready (lib/wheelGeometry), the centre and the way into the goal are the
// caller's; the plan done adds the gold shimmer of the line and one burst of rays
export function NutrientWheel({
  geometry,
  state,
  children,
  action,
}: {
  geometry: wheelGeometry.WheelGeometry;
  state: wheelGeometry.DayState;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { center, ring, line, excessRing } = wheelGeometry;
  const circle = { cx: String(center), cy: String(center) };
  const goldId = useId();
  return (
    <div className={cx("nf-wheel", `nf-wheel--${state}`)} data-testid="diary-wheel">
      <div className="nf-wheel__press">
        <div className="nf-wheel__float">
          <span className="nf-wheel__plate" aria-hidden="true" />
          <svg
            className="nf-wheel__svg"
            viewBox={`0 0 ${String(wheelGeometry.size)} ${String(wheelGeometry.size)}`}
            aria-hidden="true"
            focusable="false"
          >
            {state === "done" && (
              <defs>
                <linearGradient id={goldId} x2="100%" y2="100%">
                  <stop offset="0%" className="nf-wheel__gold-stop" />
                  <stop offset="50%" className="nf-wheel__gold-stop" />
                  <stop offset="100%" className="nf-wheel__gold-stop" />
                </linearGradient>
              </defs>
            )}
            <g transform={`rotate(-90 ${String(center)} ${String(center)})`}>
              {state !== "none" && (
                <circle className="nf-wheel__track" {...circle} r={String(line.radius)} strokeWidth={String(line.track)} />
              )}
              {state !== "none" && geometry.sections.map(section => (
                <circle
                  key={`zone-${section.tone}`}
                  className={`nf-wheel__zone nf-tone-${section.tone}`}
                  {...circle}
                  r={String(ring.radius)}
                  strokeWidth={String(ring.stroke)}
                  strokeDasharray={section.zone.dasharray}
                  strokeDashoffset={section.zone.dashoffset}
                />
              ))}
              {geometry.sections.map(
                section =>
                  section.fill !== null && (
                    <circle
                      key={`fill-${section.tone}`}
                      className={`nf-wheel__fill nf-tone-${section.tone}`}
                      {...circle}
                      r={String(ring.radius)}
                      strokeWidth={String(ring.stroke)}
                      strokeDasharray={section.fill.dasharray}
                      strokeDashoffset={section.fill.dashoffset}
                    />
                  ),
              )}
              {geometry.sections.map(
                section =>
                  section.excess !== null && (
                    <circle
                      key={`excess-${section.tone}`}
                      className="nf-wheel__excess"
                      data-testid={`diary-wheel-excess-${section.tone}`}
                      {...circle}
                      r={String(excessRing.radius)}
                      strokeWidth={String(excessRing.stroke)}
                      strokeDasharray={section.excess.dasharray}
                      strokeDashoffset={section.excess.dashoffset}
                    />
                  ),
              )}
              {geometry.calories !== null && (
                <circle
                  className={state === "done" ? "nf-wheel__line--gold" : "nf-wheel__line"}
                  {...circle}
                  r={String(line.radius)}
                  strokeWidth={String(line.stroke)}
                  strokeLinecap="round"
                  stroke={state === "done" ? `url(#${goldId})` : undefined}
                  strokeDasharray={geometry.calories.dasharray}
                  strokeDashoffset={geometry.calories.dashoffset}
                />
              )}
              {geometry.overflow !== null && (
                <circle
                  className="nf-wheel__overflow"
                  data-testid="diary-wheel-overflow"
                  {...circle}
                  r={String(line.radius)}
                  strokeWidth={String(line.stroke)}
                  strokeLinecap="round"
                  strokeDasharray={geometry.overflow.dasharray}
                  strokeDashoffset={geometry.overflow.dashoffset}
                />
              )}
            </g>
          </svg>
          {state === "done" && <span className="nf-wheel__rays" aria-hidden="true" />}
          <div className="nf-wheel__center">{children}</div>
        </div>
      </div>
      {action}
    </div>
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
