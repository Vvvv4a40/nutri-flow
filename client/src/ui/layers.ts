// page helpers of the shell: layers over it, input blocking and the keyboard inset (navigation.mjs of the blazor client)
const layers = new Map<string, { inerted: HTMLElement[]; opener: Element | null }>();

// a full-screen layer makes the rest of the page inert at every level up to the body, so tab and screen readers stay
// inside, and remembers the focused control to give the focus back when it closes. the live region, open dialogs and
// alerts stay reachable
export function enterLayer(key: string, element: HTMLElement | null, activeElement: Element | null = document.activeElement): void {
  if (element === null || layers.has(key)) return;
  const inerted: HTMLElement[] = [];
  let node: HTMLElement = element;
  while (node.parentElement !== null && node.tagName !== "BODY") {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of parent.children) {
      if (!(sibling instanceof HTMLElement) || sibling === node || sibling.inert || keepsReachable(sibling)) continue;
      sibling.inert = true;
      inerted.push(sibling);
    }
    node = parent;
  }

  layers.set(key, { inerted, opener: activeElement });
}

// the layer element may already be gone from the page, so the layer is found by its key
export function leaveLayer(key: string): void {
  const layer = layers.get(key);
  if (layer === undefined) return;
  layers.delete(key);
  for (const sibling of layer.inerted) sibling.inert = false;
  const opener = layer.opener;
  if (opener instanceof HTMLElement && opener.isConnected && opener.closest("[inert]") === null) {
    opener.focus({ preventScroll: true });
  }
}

// the transparent blocker stops pointers; keyboard and screen reader activation reach controls directly,
// so while an action runs they are dropped too, except inside a dialog the action itself opened
function blockInput(event: Event): void {
  if (event instanceof KeyboardEvent && event.key !== "Enter" && event.key !== " ") return;
  if (event.target instanceof Element && event.target.closest("dialog[open]") !== null) return;
  event.preventDefault();
  event.stopPropagation();
}

export function setInputBlocked(blocked: boolean, doc: Document = document): void {
  for (const type of ["click", "keydown"]) {
    if (blocked) doc.addEventListener(type, blockInput, true);
    else doc.removeEventListener(type, blockInput, true);
  }
}

// ios safari keeps fixed panels under the on-screen keyboard; the inset lets a form lift its pinned footer above it
export function keyboardInset(viewport: VisualViewport | null, layoutHeight: number): number {
  if (viewport === null) return 0;
  return Math.max(0, Math.round(layoutHeight - viewport.height - viewport.offsetTop));
}

// the box of a fixed element is what the form is laid out in. window.innerHeight is not: some ios versions shrink it
// with the keyboard while fixed elements stay full height, and the inset came out as zero
export function fixedLayoutHeight(probe: Element | null, target: Window): number {
  return probe?.getBoundingClientRect().height || target.innerHeight;
}

export function watchKeyboard(target: Window = window): () => void {
  const viewport = target.visualViewport as VisualViewport | null | undefined;
  const root = target.document.documentElement;
  // older browsers and jsdom have no visual viewport at all, not even null
  if (viewport === null || viewport === undefined) return () => {};
  const probe = target.document.createElement("div");
  probe.className = "nf-layout-probe";
  probe.setAttribute("aria-hidden", "true");
  root.append(probe);

  const update = () => {
    root.style.setProperty("--keyboard-inset", `${String(keyboardInset(viewport, fixedLayoutHeight(probe, target)))}px`);
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    probe.remove();
  };
}

function keepsReachable(element: Element): boolean {
  return element.tagName === "DIALOG" || element.tagName === "SCRIPT" || element.matches("[aria-live], [role=alert]");
}
