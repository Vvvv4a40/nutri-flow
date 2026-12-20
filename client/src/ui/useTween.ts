import { useEffect, useRef, useState } from "react";
import { readMotion, type Motion } from "../lib/motion";

export interface TweenTiming {
  readonly delay: number;
  readonly duration: number;
}

// how a value moves: first is the arrival of the component, later calls are changes of its values
export type TweenPlan = (index: number, motion: Motion, first: boolean) => TweenTiming;

// values that count from where they are shown to their targets on the --ease-out curve, so a number and the line it
// describes move together. the first targets count up from zero; with reduced motion the targets are shown at once
export function useTween(targets: readonly number[], plan: TweenPlan): readonly number[] {
  const [motion, setMotion] = useState(readMotion);
  const [shown, setShown] = useState<readonly number[]>(() => targets.map(() => 0));
  const current = useRef<readonly number[]>(shown);
  const first = useRef(true);
  const key = targets.map(String).join(" ");

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      const next = readMotion();
      if (next === null) {
        const final = key.split(" ").map(Number);
        current.current = final;
        first.current = false;
        setShown(final);
      }
      setMotion(next);
    };
    preference.addEventListener("change", update);
    return () => {
      preference.removeEventListener("change", update);
    };
  }, [key]);

  useEffect(() => {
    if (motion === null) return;
    const to = key.split(" ").map(Number);
    const from = current.current.length === to.length ? current.current : to.map(() => 0);
    if (to.every((target, index) => target === from[index])) return;
    const timings = to.map((_, index) => plan(index, motion, first.current));
    first.current = false;
    let start: number | null = null;
    let frame = 0;
    const step = (now: number) => {
      const began = (start ??= now);
      const times = timings.map(timing => (now - began - timing.delay) / Math.max(1, timing.duration));
      const next = to.map((target, index) => {
        const origin = from[index] ?? 0;
        return origin + (target - origin) * motion.easeOut(Math.min(1, Math.max(0, times[index] ?? 1)));
      });
      current.current = next;
      setShown(next);
      if (times.some(time => time < 1)) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [key, motion, plan]);

  return motion === null ? targets : shown;
}
