// a problem the api described: the status, the machine code the client chooses its text by, and the details
export class ApiException extends Error {
  override readonly name = "ApiException";

  constructor(
    readonly status: number,
    readonly code: string,
    readonly title: string | null,
    readonly detail: string | null,
    // field name → messages, from a validation problem
    readonly errors: Readonly<Record<string, readonly string[]>>,
    // seconds from Retry-After, for example when the ai provider limited the requests
    readonly retryAfterSeconds: number | null,
    // the parsed json of the answer, problem or not; null without one
    readonly body: unknown = null,
  ) {
    super(detail ?? title ?? `HTTP ${status} ${code}`);
  }
}

// the request never reached the server or the answer never came back: offline, dns, a dropped connection
export class NetworkError extends Error {
  override readonly name = "NetworkError";

  constructor(options?: { cause?: unknown }) {
    super("The server could not be reached.", options);
  }
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
