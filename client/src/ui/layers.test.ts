import { afterEach, describe, expect, test, vi } from "vitest";
import { enterLayer, fixedLayoutHeight, keyboardInset, leaveLayer, setInputBlocked } from "./layers";

const layerKeys = new Set<string>();

function openLayer(key: string, element: HTMLElement | null, opener: Element | null = document.activeElement) {
  layerKeys.add(key);
  enterLayer(key, element, opener);
}

function page() {
  const app = document.createElement("div");
  const shell = document.createElement("div");
  const header = document.createElement("header");
  const main = document.createElement("main");
  const content = document.createElement("section");
  const bottom = document.createElement("nav");
  const opener = document.createElement("button");
  const live = document.createElement("div");
  live.setAttribute("aria-live", "polite");
  const dialog = document.createElement("dialog");
  const alert = document.createElement("div");
  alert.setAttribute("role", "alert");
  const template = document.createElement("template");
  const script = document.createElement("script");
  content.append(opener);
  main.append(content);
  shell.append(header, main, bottom);
  app.append(shell, live, dialog, script);
  document.body.append(app, alert, template);
  return { app, shell, header, main, content, bottom, opener, live, dialog, alert, template, script };
}

afterEach(() => {
  for (const key of [...layerKeys].reverse()) leaveLayer(key);
  layerKeys.clear();
  setInputBlocked(false);
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe("layers", () => {
  test("a layer beside the shell keeps live regions, dialogs, alerts and scripts reachable", () => {
    const dom = page();
    const form = document.createElement("div");
    dom.app.append(form);
    dom.opener.focus();
    const focus = vi.spyOn(dom.opener, "focus");

    openLayer("form", form);

    expect(dom.shell.inert).toBe(true);
    expect(dom.template.inert).toBe(true);
    for (const element of [form, dom.app, dom.live, dom.dialog, dom.alert, dom.script]) {
      expect(element.inert).not.toBe(true);
    }

    form.remove();
    leaveLayer("form");
    leaveLayer("form");

    expect(dom.shell.inert).toBe(false);
    expect(dom.template.inert).toBe(false);
    expect(document.activeElement).toBe(dom.opener);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  test("a layer inside the shell makes its content, header and navigation inert", () => {
    const dom = page();
    const form = document.createElement("div");
    dom.main.append(form);

    openLayer("inside", form, null);

    for (const element of [dom.content, dom.header, dom.bottom]) expect(element.inert).toBe(true);
    expect(dom.shell.inert).not.toBe(true);

    leaveLayer("inside");

    for (const element of [dom.content, dom.header, dom.bottom]) expect(element.inert).toBe(false);
  });

  test("a nested layer preserves the first layer's inert state and returns focus inside it", () => {
    const dom = page();
    const first = document.createElement("div");
    const secondOpener = document.createElement("button");
    first.append(secondOpener);
    dom.app.append(first);
    dom.opener.focus();
    openLayer("first", first);

    const second = document.createElement("div");
    const heading = document.createElement("h1");
    heading.tabIndex = -1;
    second.append(heading);
    dom.app.append(second);
    secondOpener.focus();
    openLayer("second", second);
    heading.focus();

    expect(first.inert).toBe(true);
    leaveLayer("second");

    expect(first.inert).toBe(false);
    expect(dom.shell.inert).toBe(true);
    expect(document.activeElement).toBe(secondOpener);

    leaveLayer("first");

    expect(dom.shell.inert).toBe(false);
    expect(document.activeElement).toBe(dom.opener);
  });

  test.each(["removed", "inert"])("a %s opener does not take focus", state => {
    const dom = page();
    const form = document.createElement("div");
    dom.app.append(form);
    dom.opener.focus();
    openLayer("form", form);
    if (state === "removed") dom.opener.remove();
    else dom.content.setAttribute("inert", "");
    const focus = vi.spyOn(dom.opener, "focus");

    leaveLayer("form");

    expect(focus).not.toHaveBeenCalled();
  });
});

describe("setInputBlocked", () => {
  test("activation is blocked outside an open dialog until the action finishes", () => {
    const outside = document.createElement("button");
    const dialog = document.createElement("dialog");
    dialog.open = true;
    const inside = document.createElement("button");
    dialog.append(inside);
    document.body.append(outside, dialog);
    const activated = vi.fn();
    outside.addEventListener("click", activated);
    outside.addEventListener("keydown", activated);
    inside.addEventListener("click", activated);
    inside.addEventListener("keydown", activated);
    const events = () => [
      new MouseEvent("click", { bubbles: true, cancelable: true }),
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
    ];

    setInputBlocked(true);
    for (const event of events()) {
      expect(outside.dispatchEvent(event)).toBe(false);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(activated).not.toHaveBeenCalled();

    const letter = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    expect(outside.dispatchEvent(letter)).toBe(true);
    expect(activated).toHaveBeenCalledTimes(1);
    for (const event of events()) expect(inside.dispatchEvent(event)).toBe(true);
    expect(activated).toHaveBeenCalledTimes(4);

    dialog.open = false;
    for (const event of events()) expect(inside.dispatchEvent(event)).toBe(false);
    expect(activated).toHaveBeenCalledTimes(4);

    setInputBlocked(false);
    for (const event of events()) expect(outside.dispatchEvent(event)).toBe(true);
    expect(activated).toHaveBeenCalledTimes(7);
  });
});

describe("keyboard layout", () => {
  test.each([
    { height: 480, offsetTop: 0, expected: 332 },
    { height: 480, offsetTop: 40, expected: 292 },
    { height: 900, offsetTop: 0, expected: 0 },
    { height: 480.4, offsetTop: 40.2, expected: 291 },
  ])("keyboard inset uses viewport height $height and offset $offsetTop", ({ height, offsetTop, expected }) => {
    const viewport = { height, offsetTop } as VisualViewport;

    expect(keyboardInset(viewport, 812)).toBe(expected);
  });

  test("keyboard inset is zero without a visual viewport", () => {
    expect(keyboardInset(null, 812)).toBe(0);
  });

  test("fixed layout height uses the probe when the window shrinks with the keyboard", () => {
    const probe = document.createElement("div");
    vi.spyOn(probe, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 375, 812));
    vi.stubGlobal("innerHeight", 480);

    const layout = fixedLayoutHeight(probe, window);

    expect(layout).toBe(812);
    expect(keyboardInset({ height: 480, offsetTop: 0 } as VisualViewport, layout)).toBe(332);
  });

  test("fixed layout height falls back to the window for a missing or unmeasured probe", () => {
    vi.stubGlobal("innerHeight", 700);

    expect(fixedLayoutHeight(null, window)).toBe(700);
    expect(fixedLayoutHeight(document.createElement("div"), window)).toBe(700);
  });
});
