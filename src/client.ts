export const VERSION = "0.1.0";
export const DEFAULT_BASE_URL = "https://api.postyard.dev";

const TIMEOUT_MS = 30_000;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export class PostyardError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

export interface Message {
  id: string;
  conversation_id: string;
  mailbox_id: string;
  direction: "inbound" | "outbound" | "draft";
  folder: string;
  received_at: string;
  is_handled: boolean;
  [field: string]: unknown;
}

export interface Conversation {
  id: string;
  mailbox_id: string;
  last_message_at: string;
  [field: string]: unknown;
}

export interface RequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

/** IDs go into URL paths, so anything that is not a UUID is refused before the request. */
export function checkedId(field: string, value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value)) {
    throw new PostyardError("invalid", `${field} must be a UUID from an earlier Postyard result.`);
  }
  return value;
}

function checkedBaseUrl(raw: string | undefined): string {
  const url = URL.canParse(raw || DEFAULT_BASE_URL) ? new URL(raw || DEFAULT_BASE_URL) : undefined;
  const allowed = url?.protocol === "https:" || (url?.protocol === "http:" && LOOPBACK.has(url.hostname));
  if (!url || !allowed || url.username) {
    throw new PostyardError("invalid_base_url", "The plugin's baseUrl must be an https URL.");
  }
  return url.href.replace(/\/+$/, "");
}

export class PostyardClient {
  readonly #baseUrl: string;
  readonly #apiKey: string;

  constructor(config: { apiKey?: unknown; baseUrl?: string }) {
    this.#baseUrl = checkedBaseUrl(config.baseUrl);
    this.#apiKey = typeof config.apiKey === "string" ? config.apiKey.trim() : "";
    if (!this.#apiKey) {
      throw new PostyardError("not_configured", "plugins.entries.postyard.config.apiKey is not set.");
    }
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = new URL(this.#baseUrl + path);
    for (const [name, value] of Object.entries(options.query ?? {})) {
      // Models fill optional parameters with "", which the API refuses.
      if (value !== undefined && value !== "") url.searchParams.set(name, String(value));
    }
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        method,
        // The API never redirects, so a redirect must not carry the key anywhere.
        redirect: "error",
        signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
        headers: {
          accept: "application/json",
          authorization: `Bearer ${this.#apiKey}`,
          "content-type": "application/json",
          "user-agent": `postyard-openclaw/${VERSION}`,
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new PostyardError("unreachable", "Postyard could not be reached. Try again later.");
    }
    const text = await response.text();
    if (!response.ok) throw apiError(response, text);
    return (text ? JSON.parse(text) : undefined) as T;
  }
}

function apiError(response: Response, text: string): PostyardError {
  try {
    const { error } = JSON.parse(text) as { error: { code: string; message: string; request_id?: string } };
    const retry = response.headers.get("retry-after");
    const details = [error.request_id && `request ${error.request_id}`, retry && `retry after ${retry} s`];
    const suffix = details.filter(Boolean).join(", ");
    return new PostyardError(error.code, suffix ? `${error.message} (${suffix})` : error.message);
  } catch {
    return new PostyardError("http_error", `Postyard answered HTTP ${response.status}.`);
  }
}
