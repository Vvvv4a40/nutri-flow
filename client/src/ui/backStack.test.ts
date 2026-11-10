import { beforeEach, describe, expect, test } from "vitest";
import { BackStack } from "./backStack";

let entries: number;
let backSteps: number;
let busy: boolean;
let closed: string[];

function create() {
  return new BackStack(
    {
      push: () => {
        entries++;
      },
      back: () => {
        backSteps++;
      },
    },
    () => busy,
  );
}

const close = (name: string) => () => {
  closed.push(name);
};

beforeEach(() => {
  entries = 0;
  backSteps = 0;
  busy = false;
  closed = [];
});

describe("BackStack", () => {
  test("system back closes the top layer only", async () => {
    const stack = create();
    await stack.push(close("section"));
    await stack.push(close("form"));

    await stack.onPopState();

    expect(closed).toEqual(["form"]);
    expect(stack.depth).toBe(1);
    expect(entries).toBe(2);
  });

  test("a back control goes through the browser once even when pressed twice", async () => {
    const stack = create();
    await stack.push(close("section"));
    await stack.push(close("form"));

    stack.back();
    stack.back();
    // the step joins the queue of steps, so it reaches the browser a moment later
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(backSteps).toBe(1);
    expect(closed).toEqual([]);

    await stack.onPopState();
    expect(closed).toEqual(["form"]);
  });

  test("a layer closed by the app gives back its entry without its back action", async () => {
    const stack = create();
    await stack.push(close("section"));
    const form = await stack.push(close("form"));

    await form.remove();
    await form.remove();
    expect(backSteps).toBe(1);
    await stack.onPopState();

    expect(closed).toEqual([]);
    expect(stack.depth).toBe(1);
    await stack.onPopState();
    expect(closed).toEqual(["section"]);
  });

  test("a new layer waits until the browser finished the step of a closed one", async () => {
    const stack = create();
    await stack.push(close("section"));
    const sheet = await stack.push(close("sheet"), { closesWhileBusy: true });

    await sheet.remove();
    let confirmed = false;
    const confirm = stack.push(close("confirm"), { closesWhileBusy: true }).then(layer => {
      confirmed = true;
      return layer;
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(entries).toBe(2);
    expect(confirmed).toBe(false);

    await stack.onPopState();
    await confirm;
    expect(entries).toBe(3);
    expect(closed).toEqual([]);

    await stack.onPopState();
    await stack.onPopState();
    expect(closed).toEqual(["confirm", "section"]);
  });

  test("a running action keeps its form and the entry comes back", async () => {
    const stack = create();
    await stack.push(close("form"));
    busy = true;

    await stack.onPopState();

    expect(closed).toEqual([]);
    expect(stack.depth).toBe(1);
    expect(entries).toBe(2);
  });

  test("a dialog of a running action still closes with back", async () => {
    const stack = create();
    await stack.push(close("form"));
    await stack.push(close("dialog"), { closesWhileBusy: true });
    busy = true;

    await stack.onPopState();

    expect(closed).toEqual(["dialog"]);
  });

  test("a form with unsaved work stays when the user keeps it", async () => {
    const stack = create();
    let leave = false;
    let asked = 0;
    await stack.push(close("section"));
    await stack.push(close("builder"), {
      canLeave: () => {
        asked++;
        return Promise.resolve(leave);
      },
    });

    await stack.onPopState();

    expect(closed).toEqual([]);
    expect(stack.depth).toBe(2);
    // the entry the browser removed comes back
    expect(entries).toBe(3);

    leave = true;
    await stack.onPopState();

    expect(closed).toEqual(["builder"]);
    expect(stack.depth).toBe(1);
    expect(asked).toBe(2);
  });

  test("two layers closed by the app together step back one after another", async () => {
    const stack = create();
    await stack.push(close("section"));
    const builder = await stack.push(close("builder"));
    const portion = await stack.push(close("portion"));

    const both = Promise.all([portion.remove(), builder.remove()]);
    await new Promise(resolve => setTimeout(resolve, 20));
    // the second step waits for the popstate of the first
    expect(backSteps).toBe(1);

    await stack.onPopState();
    await both;
    expect(backSteps).toBe(2);
    await stack.onPopState();

    // the next real back closes the section, nothing is swallowed
    await stack.onPopState();
    expect(closed).toEqual(["section"]);
    expect(stack.depth).toBe(0);
  });

  test("the section layer stays under a form pushed before it", async () => {
    const stack = create();
    await stack.push(close("form"));
    await stack.push(close("section"), { bottom: true });

    await stack.onPopState();

    expect(closed).toEqual(["form"]);
  });

  test("back without layers leaves the app to the browser", async () => {
    const stack = create();

    stack.back();
    await stack.onPopState();

    expect(backSteps).toBe(0);
    expect(stack.depth).toBe(0);
  });
});
