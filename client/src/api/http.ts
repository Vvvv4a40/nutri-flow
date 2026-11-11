import { version } from "../../package.json";
import { ApiException, NetworkError, isAbort } from "./errors";
import type { paths } from "./schema";

export const clientHeader = "X-NutriFlow-Client";

// told about any 401 of a signed-in request: the cookie expired or the account is gone on another device
let unauthorizedHandler: (() => void) | null = null;

export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export type Method = "get" | "post" | "put" | "delete";

// the paths of client/openapi.json that answer this method; a typo or a removed endpoint fails the type check
export type PathsFor<M extends Method> = {
  [P in keyof paths]: [NonNullable<paths[P][M]>] extends [never] ? never : P;
}[keyof paths];

type Operation<P extends keyof paths, M extends Method> = NonNullable<paths[P][M]>;

type PathParams<O> = O extends { parameters: { path: infer T } } ? T : undefined;
type QueryParams<O> = O extends { parameters: { query?: infer T } } ? NonNullable<T> : never;
type Body<O> = O extends { requestBody: { content: infer C } } | { requestBody?: { content: infer C } }
  ? C extends { "application/json": infer B }
    ? B
    : C extends { "multipart/form-data": unknown }
      ? FormData
      : undefined
  : undefined;

type Responses<O> = O extends { responses: infer R } ? R : never;
type JsonContent<R> = R extends { content: { "application/json": infer B } } ? B : undefined;
type SuccessStatus = 200 | 201 | 202 | 204;

// the body of a successful answer as the api describes it; 204 and non-json answers are undefined
export type ResponseOf<P extends keyof paths, M extends Method> = {
  [S in keyof Responses<Operation<P, M>>]: S extends SuccessStatus ? JsonContent<Responses<Operation<P, M>>[S]> : never;
}[keyof Responses<Operation<P, M>>];

export type RequestOptions<O> = {
  signal?: AbortSignal;
  // the same key on a retry lets the server recognise the request it already handled
  idempotencyKey?: string;
  // the version the user saw: a preview token of a calculation or the revision of a diary entry
  ifMatch?: string | number;
} & (PathParams<O> extends undefined ? { path?: undefined } : { path: PathParams<O> }) &
  ([QueryParams<O>] extends [never] ? { query?: undefined } : { query?: QueryParams<O> }) &
  (Body<O> extends undefined ? { body?: undefined } : { body: Body<O> });

export async function apiRequest<M extends Method, P extends PathsFor<M>>(
  method: M,
  path: P,
  options: RequestOptions<Operation<P, M>>,
): Promise<ResponseOf<P, M>> {
  const { signal, idempotencyKey, ifMatch, path: pathParams, query, body } = options as {
    signal?: AbortSignal;
    idempotencyKey?: string;
    ifMatch?: string | number;
    path?: Record<string, unknown>;
    query?: Record<string, unknown>;
    body?: unknown;
  };

  // a page of another site cannot add this header without a cors preflight, so the server takes it as a sign
  // that the request comes from this app and not from a form somewhere else that carries the cookie
  const headers = new Headers({ Accept: "application/json", [clientHeader]: version });
  let content: BodyInit | undefined;
  if (body instanceof FormData) {
    // the browser sets the multipart boundary itself
    content = body;
  } else if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    content = JSON.stringify(body);
  }

  if (idempotencyKey !== undefined) headers.set("Idempotency-Key", idempotencyKey);
  if (ifMatch !== undefined) headers.set("If-Match", quoteEntityTag(ifMatch));

  let response: Response;
  try {
    response = await fetch(buildUrl(path, pathParams, query), {
      method: method.toUpperCase(),
      headers,
      body: content ?? null,
      signal: signal ?? null,
      credentials: "same-origin",
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new NetworkError({ cause: error });
  }

  if (!response.ok) {
    const problem = await readProblem(response);
    // a wrong password is a 401 too, but with its own code: only the generic one means the sign-in is gone
    if (problem.status === 401 && problem.code === "unauthorized") unauthorizedHandler?.();
    throw problem;
  }
  return (await readBody(response)) as ResponseOf<P, M>;
}

export function buildUrl(
  template: string,
  pathParams: Record<string, unknown> | undefined,
  query: Record<string, unknown> | undefined,
): string {
  const path = template.replace(/\{(\w+)\}/g, (_, name: string) => {
    const value = pathParams?.[name];
    if (value === undefined || value === null) throw new Error(`Path parameter "${name}" is missing for ${template}.`);
    return encodeURIComponent(formatValue(value));
  });

  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null) search.append(name, formatValue(value));
  }

  const text = search.toString();
  return text === "" ? path : `${path}?${text}`;
}

function formatValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  throw new Error(`Only strings, numbers and booleans go into a url, got ${typeof value}.`);
}

// the server accepts exactly one quoted value, as an etag is written
export function quoteEntityTag(value: string | number): string {
  return `"${String(value)}"`;
}

async function readBody(response: Response): Promise<unknown> {
  if (response.status === 204 || !isJson(response)) return undefined;
  const text = await response.text();
  return text === "" ? undefined : (JSON.parse(text) as unknown);
}

export async function readProblem(response: Response): Promise<ApiException> {
  const json = isJson(response);
  let body: unknown = null;
  if (json) {
    try {
      body = await response.json();
    } catch {
      // an unreadable body leaves only the status
    }
  }

  const problem = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  return new ApiException(
    response.status,
    stringOrNull(problem.code) ?? fallbackCode(response.status, json),
    stringOrNull(problem.title),
    stringOrNull(problem.detail),
    readErrors(problem.errors),
    readRetryAfter(response.headers.get("Retry-After")),
    // a refusal can carry data instead of a problem: a 409 of confirm returns the calculation as it is now
    body,
  );
}

// a json answer without a code is a body of the api itself, like the calculation in a 409 of confirm, and gets the code
// the server gives by status (ApiProblems.DefaultCode); any other answer came from something in between, like a proxy
function fallbackCode(status: number, json: boolean): string {
  if (!json) return status >= 500 ? "server_unavailable" : "unexpected_response";
  const codes: Record<number, string> = {
    400: "invalid_request",
    401: "unauthorized",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    412: "precondition_failed",
    413: "payload_too_large",
    415: "unsupported_media_type",
    422: "unprocessable",
    428: "precondition_required",
    429: "too_many_requests",
    502: "external_service_failed",
    503: "service_unavailable",
    504: "external_service_timeout",
  };
  return codes[status] ?? (status >= 500 ? "internal_error" : "error");
}

// seconds or an http date; the answer is whole seconds, at least one when the header is there
export function readRetryAfter(value: string | null, now: number = Date.now()): number | null {
  if (value === null || value.trim() === "") return null;
  if (/^\d+$/.test(value.trim())) return Math.max(1, Number(value.trim()));
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(1, Math.ceil((date - now) / 1000));
}

function readErrors(value: unknown): Record<string, string[]> {
  if (typeof value !== "object" || value === null) return {};
  const errors: Record<string, string[]> = {};
  for (const [field, messages] of Object.entries(value)) {
    if (Array.isArray(messages)) errors[field] = messages.filter((message): message is string => typeof message === "string");
  }

  return errors;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function isJson(response: Response): boolean {
  const type = response.headers.get("Content-Type") ?? "";
  return type.includes("application/json") || type.includes("application/problem+json");
}
