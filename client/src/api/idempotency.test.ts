import { describe, expect, test, vi } from "vitest";
import { ApiException, NetworkError } from "./errors";
import { IdempotentAction } from "./idempotency";

function counterKeys() {
  let next = 0;
  return () => `key-${String(++next)}`;
}

function problem(status: number, code: string) {
  return new ApiException(status, code, null, null, {}, null);
}

const portion = { productId: 7, grams: 150, mealDate: "2026-11-10" };

describe("IdempotentAction", () => {
  test("repeats a failed request with the same key until it succeeds", async () => {
    const action = new IdempotentAction(counterKeys());
    const send = vi
      .fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(new NetworkError())
      .mockRejectedValueOnce(problem(503, "service_unavailable"))
      .mockResolvedValueOnce("saved");

    await expect(action.run(portion, send)).rejects.toBeInstanceOf(NetworkError);
    await expect(action.run(portion, send)).rejects.toBeInstanceOf(ApiException);
    await expect(action.run(portion, send)).resolves.toBe("saved");

    expect(send.mock.calls.map(([key]) => key)).toEqual(["key-1", "key-1", "key-1"]);
    expect(action.pendingKey).toBeNull();
  });

  test("starts a new operation after success", async () => {
    const action = new IdempotentAction(counterKeys());
    const send = vi.fn((key: string) => Promise.resolve(key));

    await action.run(portion, send);
    await action.run(portion, send);

    expect(send.mock.calls.map(([key]) => key)).toEqual(["key-1", "key-2"]);
  });

  test("takes a new key when the request changed", async () => {
    const action = new IdempotentAction(counterKeys());
    const send = vi.fn<(key: string) => Promise<string>>().mockRejectedValueOnce(new NetworkError()).mockResolvedValue("saved");

    await action.run(portion, send).catch(() => undefined);
    await action.run({ ...portion, grams: 200 }, send);

    expect(send.mock.calls.map(([key]) => key)).toEqual(["key-1", "key-2"]);
  });

  test("forgets the key after a definite refusal, keeps it after a timeout or a limit", async () => {
    const action = new IdempotentAction(counterKeys());
    const send = vi
      .fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(problem(429, "too_many_requests"))
      .mockRejectedValueOnce(problem(408, "error"))
      .mockRejectedValueOnce(problem(400, "validation_failed"))
      .mockResolvedValueOnce("saved");

    for (let attempt = 0; attempt < 4; attempt++) await action.run(portion, send).catch(() => undefined);

    expect(send.mock.calls.map(([key]) => key)).toEqual(["key-1", "key-1", "key-1", "key-2"]);
  });

  test("keeps the key after a cancelled request", async () => {
    const action = new IdempotentAction(counterKeys());
    const send = vi
      .fn<(key: string) => Promise<string>>()
      .mockRejectedValueOnce(new DOMException("aborted", "AbortError"))
      .mockResolvedValueOnce("saved");

    await action.run(portion, send).catch(() => undefined);
    await action.run(portion, send);

    expect(send.mock.calls.map(([key]) => key)).toEqual(["key-1", "key-1"]);
  });

  test("uses a uuid by default", async () => {
    const send = vi.fn((key: string) => Promise.resolve(key));

    const key = await new IdempotentAction().run(portion, send);

    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
