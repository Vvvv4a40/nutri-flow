import { useRef, type MouseEvent, type PointerEvent } from "react";
import { parseDuration } from "../lib/motion";

const axisSlop = 10;
const swipeDistance = 48;
const travelLimit = 124;

type Drag = { id: number; x: number; y: number; locked: boolean };

// Vertical motion stays with the browser. The wheel only captures a horizontal drag after intent is clear.
export function useDiarySwipe(onSwipe: ((step: -1 | 1) => void) | undefined) {
  const drag = useRef<Drag | null>(null);
  const moved = useRef(false);
  const animation = useRef<Animation | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (onSwipe === undefined || !event.isPrimary || event.button !== 0) return;
    moved.current = false;
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current;
    if (active === null || event.pointerId !== active.id) return;
    const x = event.clientX - active.x;
    const y = event.clientY - active.y;
    if (!active.locked) {
      if (Math.abs(y) >= axisSlop && Math.abs(y) >= Math.abs(x)) drag.current = null;
      if (Math.abs(x) < axisSlop || Math.abs(x) <= Math.abs(y)) return;
      active.locked = true;
      moved.current = true;
      animation.current?.cancel();
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const travel = Math.max(-travelLimit, Math.min(travelLimit, x * 0.7));
      event.currentTarget.style.setProperty("--wheel-drag", `${String(travel)}px`);
    }
  }

  function release(event: PointerEvent<HTMLDivElement>, cancelled: boolean) {
    const active = drag.current;
    if (active === null || event.pointerId !== active.id) return;
    drag.current = null;
    if (!active.locked) return;
    const element = event.currentTarget;
    const x = event.clientX - active.x;
    const step = Math.abs(x) < swipeDistance || cancelled ? null : x < 0 ? 1 : -1;
    const start = element.style.getPropertyValue("--wheel-drag");
    element.style.removeProperty("--wheel-drag");
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const css = getComputedStyle(element);
      const duration = parseDuration(css.getPropertyValue("--motion-base"));
      const easing = css.getPropertyValue("--ease-out").trim();
      const from = step === null ? start : `${String(step * 60)}px`;
      animation.current = element.animate(
        [{ translate: from || "0px", opacity: step === null ? 1 : 0.45 }, { translate: "0px", opacity: 1 }],
        { duration, easing },
      );
    }
    if (step !== null) onSwipe?.(step);
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp: (event: PointerEvent<HTMLDivElement>) => { release(event, false); },
    onPointerCancel: (event: PointerEvent<HTMLDivElement>) => { release(event, true); },
    onLostPointerCapture: (event: PointerEvent<HTMLDivElement>) => {
      // Touch starts with implicit capture on the goal button. Moving capture to the wheel does not end the gesture.
      if (event.target === event.currentTarget) release(event, true);
    },
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      if (!moved.current || event.detail === 0) return;
      moved.current = false;
      event.stopPropagation();
      event.preventDefault();
    },
  };
}
