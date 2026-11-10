import { describe, expect, test, vi } from "vitest";
import { ActionRunner } from "./actionRunner";
import { DialogService } from "./dialogs";

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve = () => {};
  const promise = new Promise<void>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

async function waitUntil(condition: () => boolean) {
  await vi.waitFor(() => {
    expect(condition()).toBe(true);
  });
}

// the fake timer ignores the abort, like a timer that already fired: the runner itself must drop late spinners
function create() {
  const dialogs = new DialogService();
  const delays: Deferred[] = [];
  const runner = new ActionRunner(
    dialogs,
    () => {
      const delay = deferred();
      delays.push(delay);
      return delay.promise;
    },
    () => {},
  );
  return { runner, dialogs, delays };
}

describe("ActionRunner", () => {
  test("a second action is ignored while the first runs", async () => {
    const { runner } = create();
    const release = deferred();
    let runs = 0;

    const first = runner.run(async () => {
      runs++;
      await release.promise;
    });
    await runner.run(() => {
      runs++;
    });
    expect(runner.isBusy).toBe(true);

    release.resolve();
    await first;
    expect(runs).toBe(1);
    expect(runner.isBusy).toBe(false);
  });

  test("the spinner appears only after the delay and not after the action", async () => {
    const { runner, delays } = create();
    const release = deferred();
    const action = runner.run(() => release.promise);
    expect(runner.showsActivity).toBe(false);

    delays[0]?.resolve();
    await waitUntil(() => runner.showsActivity);

    release.resolve();
    await action;
    expect(runner.showsActivity).toBe(false);
  });

  test("a fast action never shows the spinner", async () => {
    const { runner, delays } = create();
    await runner.run(() => {});

    delays[0]?.resolve();
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(runner.showsActivity).toBe(false);
  });

  test("progress text belongs to its button until the action ends", async () => {
    const { runner } = create();
    const release = deferred();
    const action = runner.run(async () => {
      runner.showProgress("parse", "Разбираю описание…");
      await release.promise;
    });
    expect([runner.progressKey, runner.progressText]).toEqual(["parse", "Разбираю описание…"]);

    release.resolve();
    await action;
    expect(runner.progressKey).toBeNull();
    expect(runner.progressText).toBeNull();
  });

  test("a failure is shown as an alert with the russian message", async () => {
    const { runner, dialogs } = create();
    const action = runner.run(() => {
      throw new Error("Укажите вес продукта.");
    });

    await waitUntil(() => dialogs.current !== null);
    const alert = dialogs.current;
    expect(alert).toMatchObject({ title: "Не удалось выполнить действие", message: "Укажите вес продукта.", cancel: "Понятно" });
    expect(runner.isBusy).toBe(false);

    if (alert !== null) dialogs.resolve(alert, null);
    await action;
  });

  test("the spinner hides behind a dialog and returns after it", async () => {
    const { runner, dialogs, delays } = create();
    const release = deferred();
    const action = runner.run(async () => {
      await runner.confirm("Удалить запись?", "Запись исчезнет из дневника.", "Удалить", "Оставить");
      await release.promise;
    });
    await waitUntil(() => dialogs.current !== null);
    delays[0]?.resolve();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(runner.showsActivity).toBe(false);

    const request = dialogs.current;
    if (request !== null) dialogs.resolve(request, "Удалить");
    await waitUntil(() => delays.length === 2);
    delays[1]?.resolve();
    await waitUntil(() => runner.showsActivity);

    release.resolve();
    await action;
  });

  test("a repeated announcement is a new message", () => {
    const { runner } = create();
    let changes = 0;
    runner.subscribe(() => {
      changes++;
    });

    runner.announce("Введите имя.");
    const first = runner.announcementNumber;
    runner.announce("Введите имя.");

    expect(runner.announcement).toBe("Введите имя.");
    expect(runner.announcementNumber).toBe(first + 1);
    expect(changes).toBe(2);
    expect(() => {
      runner.announce(" ");
    }).toThrow();
  });
});

describe("DialogService", () => {
  test("a confirmation is true only for the accept button", async () => {
    const dialogs = new DialogService();

    const accepted = dialogs.confirm("Удалить запись?", "Запись исчезнет из дневника.", "Удалить", "Оставить");
    const request = dialogs.current;
    expect(request?.buttons).toEqual([{ text: "Удалить", role: "primary" }]);
    expect(request?.cancel).toBe("Оставить");
    expect(request?.sheet).toBe(false);
    if (request !== null) dialogs.resolve(request, "Удалить");
    expect(await accepted).toBe(true);

    const cancelled = dialogs.confirm("Удалить запись?", "Запись исчезнет из дневника.", "Удалить", "Оставить", true);
    expect(dialogs.current?.buttons[0]?.role).toBe("destructive");
    const second = dialogs.current;
    if (second !== null) dialogs.resolve(second, null);
    expect(await cancelled).toBe(false);
  });

  test("an action sheet puts the destructive choice last and answers with its text", async () => {
    const dialogs = new DialogService();

    const choice = dialogs.choose("Гречка, 150 г", "Отмена", "Удалить", "Изменить вес");
    const request = dialogs.current;

    expect(request?.sheet).toBe(true);
    expect(request?.buttons.map(button => button.text)).toEqual(["Изменить вес", "Удалить"]);
    expect(request?.buttons.at(-1)?.role).toBe("destructive");
    if (request !== null) dialogs.resolve(request, "Изменить вес");
    expect(await choice).toBe("Изменить вес");
  });

  test("dialogs wait in line and a stale answer is ignored", async () => {
    const dialogs = new DialogService();
    let changes = 0;
    dialogs.subscribe(() => {
      changes++;
    });

    const first = dialogs.alert("Первое", "Текст", "Понятно");
    const firstRequest = dialogs.current;
    let secondDone = false;
    const second = dialogs.alert("Второе", "Текст", "Понятно").then(() => {
      secondDone = true;
    });
    expect(dialogs.current).toBe(firstRequest);

    if (firstRequest !== null) {
      dialogs.resolve(firstRequest, null);
      dialogs.resolve(firstRequest, null);
    }
    await first;
    expect(dialogs.current?.title).toBe("Второе");
    expect(secondDone).toBe(false);

    const secondRequest = dialogs.current;
    if (secondRequest !== null) dialogs.resolve(secondRequest, null);
    await second;
    expect(dialogs.current).toBeNull();
    expect(changes).toBe(4);
  });
});
