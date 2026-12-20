import { useState } from "react";
import { ApiException } from "./errors";

// one user action that must not happen twice, like writing a portion to the diary. the key survives a failed attempt,
// so a retry after a dropped connection is recognised by the server; success, a definite refusal or a changed request
// start a new operation. the same key with another body is refused by the server as idempotency_conflict
export class IdempotentAction {
  private pending: { fingerprint: string; key: string } | null = null;

  constructor(private readonly newKey: () => string = () => crypto.randomUUID()) {}

  get pendingKey(): string | null {
    return this.pending?.key ?? null;
  }

  async run<T>(request: unknown, send: (key: string) => Promise<T>): Promise<T> {
    const fingerprint = JSON.stringify(request);
    if (this.pending?.fingerprint !== fingerprint) this.pending = { fingerprint, key: this.newKey() };
    const { key } = this.pending;
    try {
      const result = await send(key);
      this.pending = null;
      return result;
    } catch (error) {
      if (isDefiniteIdempotentFailure(error)) this.pending = null;
      throw error;
    }
  }
}

// a 4xx answer means the server decided and kept nothing; network errors, 408, 429 and 5xx leave the outcome unknown
export function isDefiniteIdempotentFailure(error: unknown): boolean {
  return error instanceof ApiException && error.status < 500 && error.status !== 408 && error.status !== 429;
}

// one action per form or button; the key lives as long as the component, so leaving the screen starts afresh
export function useIdempotentAction(): IdempotentAction {
  const [action] = useState(() => new IdempotentAction());
  return action;
}
