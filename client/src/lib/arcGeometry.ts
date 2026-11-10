import type { components } from "../api/schema";

type Nutrition = components["schemas"]["NutritionResponse"];
export type MacroTone = "protein" | "fat" | "carbs";
export type ArcTone = MacroTone | "track" | "accent" | "danger";

export interface ArcPath {
  readonly data: string;
  readonly tone: ArcTone;
}

export interface ArcCap {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly tone: ArcTone;
  readonly xText: string;
  readonly yText: string;
  readonly radiusText: string;
}

export interface ArcGeometry {
  readonly stroke: number;
  readonly strokeText: string;
  readonly track: ArcPath;
  readonly zones: readonly ArcPath[];
  readonly zoneCaps: readonly ArcCap[];
  readonly fill: readonly ArcPath[];
  readonly fillCaps: readonly ArcCap[];
  readonly exceeded: readonly ArcPath[];
}

export const canvasWidth = 320;
export const canvasHeight = 176;
const zoneGap = 2.4;
const minimumFill = 2.4;

function round(value: number): number {
  // math.round in .net resolves midpoint ties to even
  const scaled = value * 100;
  const lower = Math.floor(scaled);
  return (scaled - lower === 0.5 ? (lower % 2 === 0 ? lower : lower + 1) : Math.round(scaled)) / 100;
}

class Circle {
  constructor(readonly centerX: number, readonly centerY: number, readonly radius: number) {}

  private point(angle: number): readonly [number, number] {
    const radians = angle * Math.PI / 180;
    return [this.centerX + this.radius * Math.cos(radians), this.centerY - this.radius * Math.sin(radians)];
  }

  path(startAngle: number, endAngle: number): string {
    const [startX, startY] = this.point(startAngle);
    const [endX, endY] = this.point(endAngle);
    const largeArc = startAngle - endAngle > 180 ? 1 : 0;
    return `M ${round(startX)} ${round(startY)} A ${round(this.radius)} ${round(this.radius)} 0 ${largeArc} 1 ${round(endX)} ${round(endY)}`;
  }

  cap(angle: number, stroke: number, tone: ArcTone): ArcCap {
    const [pointX, pointY] = this.point(angle);
    const x = round(pointX);
    const y = round(pointY);
    const radius = round(stroke / 2);
    return { x, y, radius, tone, xText: String(x), yText: String(y), radiusText: String(radius) };
  }
}

interface MacroZone {
  readonly tone: MacroTone;
  readonly eaten: number;
  readonly goal: number;
  readonly energy: number;
}

export function create(consumed: Nutrition, goal: Nutrition | null): ArcGeometry {
  const stroke = 22;
  const radius = Math.min(canvasWidth / 2 - stroke * 1.6, canvasHeight - stroke * 1.6);
  const circle = new Circle(canvasWidth / 2, canvasHeight - stroke / 2 - 2, radius);
  const ring = new Circle(circle.centerX, circle.centerY, radius + stroke * 0.8);
  const track: ArcPath = { data: circle.path(180, 0), tone: "track" };
  const zones: ArcPath[] = [];
  const zoneCaps: ArcCap[] = [];
  const fill: ArcPath[] = [];
  const fillCaps: ArcCap[] = [];
  const exceeded: ArcPath[] = [];
  const arc: ArcGeometry = { stroke, strokeText: String(round(stroke)), track, zones, zoneCaps, fill, fillCaps, exceeded };
  if (goal === null || goal.calories <= 0) return arc;

  const overCalories = consumed.calories > goal.calories;
  const macros: MacroZone[] = [
    { tone: "protein", eaten: consumed.proteinGrams, goal: goal.proteinGrams, energy: goal.proteinGrams * 4 },
    { tone: "fat", eaten: consumed.fatGrams, goal: goal.fatGrams, energy: goal.fatGrams * 9 },
    { tone: "carbs", eaten: consumed.carbohydratesGrams, goal: goal.carbohydratesGrams, energy: goal.carbohydratesGrams * 4 },
  ];
  const present = macros.filter((macro) => macro.energy > 0);
  const energy = present.reduce((sum, macro) => sum + macro.energy, 0);
  if (present.length === 0) {
    const end = 180 - 180 * Math.min(1, consumed.calories / goal.calories);
    if (consumed.calories > 0) {
      fill.push({ data: circle.path(180, end), tone: "accent" });
      fillCaps.push(circle.cap(180, stroke, "accent"), circle.cap(end, stroke, "accent"));
    }
  }

  const available = 180 - zoneGap * (present.length - 1);
  let start = 180;
  for (const [index, macro] of present.entries()) {
    const sweep = available * (macro.energy / energy);
    const zoneEnd = index === present.length - 1 ? 0 : start - sweep;
    zones.push({ data: circle.path(start, zoneEnd), tone: macro.tone });
    if (index === 0) zoneCaps.push(circle.cap(180, stroke, macro.tone));
    if (index === present.length - 1) zoneCaps.push(circle.cap(0, stroke, macro.tone));

    if (macro.eaten > 0) {
      const fraction = Math.min(1, macro.eaten / macro.goal);
      const filled = Math.min(sweep, Math.max(minimumFill, sweep * fraction));
      const fillEnd = fraction >= 1 ? zoneEnd : start - filled;
      fill.push({ data: circle.path(start, fillEnd), tone: macro.tone });
      if (index === 0) fillCaps.push(circle.cap(180, stroke, macro.tone));
      if (index === present.length - 1 && fraction >= 1) fillCaps.push(circle.cap(0, stroke, macro.tone));
      if (!overCalories && macro.eaten > macro.goal) {
        exceeded.push({ data: ring.path(start, zoneEnd), tone: "danger" });
      }
    }
    start = zoneEnd - zoneGap;
  }

  if (overCalories) exceeded.push({ data: ring.path(180, 0), tone: "danger" });
  return arc;
}
