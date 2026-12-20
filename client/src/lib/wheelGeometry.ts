import type { components } from "../api/schema";
import { tidy } from "./nutritionText";

type Nutrition = components["schemas"]["NutritionResponse"];
export type NutrientTone = "protein" | "fat" | "carbs";
export type DayState = "none" | "normal" | "over" | "done";

// the plan is done when the calories eaten are within 3 % of the goal either way; the nutrients do not count
// (founder's decision for the wheel of the diary)
export const planDoneTolerance = 0.03;

// the canvas is 244 by 244: the ring of the sections, the calorie line around it and the gap between them, where an
// excess of a nutrient is drawn
export const size = 244;
export const center = size / 2;
export const ring = { radius: 97, stroke: 28 } as const;
export const line = { radius: 120, stroke: 3.5, track: 3 } as const;
export const excessRing = { radius: 114.5, stroke: 3 } as const;
export const sectionGap = 6;

export const ringLength = 2 * Math.PI * ring.radius;
export const lineLength = 2 * Math.PI * line.radius;
const excessScale = excessRing.radius / ring.radius;

// a piece of a circle as svg dash attributes; the gap of the dash is the whole circle so the piece never repeats
export interface Stroke {
  readonly start: number;
  readonly length: number;
  readonly dasharray: string;
  readonly dashoffset: string;
}

export interface WheelSection {
  readonly tone: NutrientTone;
  readonly zone: Stroke;
  readonly fill: Stroke | null;
  readonly excess: Stroke | null;
}

export interface WheelGeometry {
  readonly sections: readonly WheelSection[];
  // the calorie line from the top, clockwise; the overflow is the second turn over it
  readonly calories: Stroke | null;
  readonly overflow: Stroke | null;
}

// svg attributes take invariant numbers: «12.5», never the «12,5» of ru-RU
export function svgNumber(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? "0" : String(rounded);
}

function stroke(start: number, length: number, circumference: number): Stroke {
  return {
    start,
    length,
    dasharray: `${svgNumber(length)} ${svgNumber(circumference)}`,
    dashoffset: svgNumber(-start),
  };
}

function piece(start: number, length: number, circumference: number): Stroke | null {
  return length >= 0.01 ? stroke(start, length, circumference) : null;
}

const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, Math.max(0, tidy(part) / whole)) : 0);

export function effectiveGoal(goal: Nutrition | null | undefined): Nutrition | null {
  return goal !== null && goal !== undefined && goal.calories > 0 ? goal : null;
}

export function dayState(consumed: Nutrition, goal: Nutrition | null | undefined): DayState {
  const target = effectiveGoal(goal);
  if (target === null) return "none";
  const difference = tidy(consumed.calories - target.calories);
  if (Math.abs(difference) <= tidy(target.calories * planDoneTolerance)) return "done";
  return difference > 0 ? "over" : "normal";
}

function nutrients(value: Nutrition): readonly [NutrientTone, number][] {
  return [
    ["protein", value.proteinGrams],
    ["fat", value.fatGrams],
    ["carbs", value.carbohydratesGrams],
  ];
}

// the ring split by grams: every present nutrient gets a section in proportion to its grams, with a gap between
// sections; the first gap is centred at the top
function zones(grams: readonly [NutrientTone, number][]): { tone: NutrientTone; grams: number; start: number; length: number }[] {
  const present = grams.filter(([, amount]) => amount > 0);
  const total = present.reduce((sum, [, amount]) => sum + amount, 0);
  if (present.length === 1) return present.map(([tone, amount]) => ({ tone, grams: amount, start: 0, length: ringLength }));
  const available = ringLength - sectionGap * present.length;
  let start = sectionGap / 2;
  return present.map(([tone, amount]) => {
    const length = (available * amount) / total;
    const zone = { tone, grams: amount, start, length };
    start += length + sectionGap;
    return zone;
  });
}

// day is what was eaten that day; frame is a frame of the animation on its way there and fills the sections and the
// line. The state comes from the day and sets the style of the calorie line.
export function create(day: Nutrition, goal: Nutrition | null | undefined, frame: Nutrition = day): WheelGeometry {
  const target = effectiveGoal(goal);
  if (target === null) {
    // without a goal the wheel shows only what was eaten: the sections split by the grams of the day
    const eaten = new Map(nutrients(frame));
    const sections = zones(nutrients(day)).map(zone => {
      const full = stroke(zone.start, zone.length, ringLength);
      const share = Math.min(1, Math.max(0, (eaten.get(zone.tone) ?? 0) / zone.grams));
      return { tone: zone.tone, zone: full, fill: share >= 1 ? full : piece(zone.start, share * zone.length, ringLength), excess: null };
    });
    return { sections, calories: null, overflow: null };
  }

  const consumed = frame;
  const state = dayState(day, goal);
  const eaten = new Map(nutrients(consumed));
  const sections = zones(nutrients(target)).map(zone => {
    const grams = eaten.get(zone.tone) ?? 0;
    const over = tidy(grams - zone.grams);
    const excess = share(over, zone.grams) * zone.length * excessScale;
    return {
      tone: zone.tone,
      zone: stroke(zone.start, zone.length, ringLength),
      fill: piece(zone.start, share(grams, zone.grams) * zone.length, ringLength),
      excess: piece(zone.start * excessScale, excess, excessRing.radius * 2 * Math.PI),
    };
  });

  const overflow = state === "done" ? 0 : share(consumed.calories - target.calories, target.calories);
  return {
    sections,
    calories: piece(0, share(consumed.calories, target.calories) * lineLength, lineLength),
    overflow: piece(0, overflow * lineLength, lineLength),
  };
}
