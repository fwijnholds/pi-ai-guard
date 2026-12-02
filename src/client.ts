import type { UserDetails } from "./identity.ts";
import { parseVerdict, type Verdict } from "./verdict.ts";

/** Default agent_type; the Island integration for Pi is registered as "dev-pi". Override with ISLAND_AGENT_TYPE. */
export const AGENT_TYPE = "dev-pi";

export type HookEventName = "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "PreModelResponse";

export interface IslandPayload {
  session_id: string;
  hook_event_name: HookEventName;
  [key: string]: unknown;
}

export interface HookRequest {
  agent_type: string;
  user_details: UserDetails;
  payload: IslandPayload;
}

export type SendOutcome =
  | { kind: "verdict"; verdict: Verdict; status: number; attempts: number }
  /** No verdict: network error, timeout, non-2xx after retries, or a non-retryable 4xx. */
  | { kind: "transport_error"; error: string; status?: number; attempts: number }
  /** The caller's signal aborted (user pressed Esc). Not a guard decision. */
  | { kind: "aborted"; attempts: number };

export interface ClientOptions {
  url: string;
  apiKey: string;
  timeoutMs: number;
  retries: number;
  fetchImpl?: typeof fetch;
  /** Base backoff in ms; attempt n waits base * 3^(n-1) plus jitter. */
  backoffMs?: number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  log?: (msg: string) => void;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        resolve();
      },
      { once: true },
    );
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export class IslandClient {
  private readonly opts: Required<Omit<ClientOptions, "log">> & { log?: (msg: string) => void };

  constructor(opts: ClientOptions) {
    this.opts = {
      fetchImpl: globalThis.fetch.bind(globalThis),
      backoffMs: 250,
      sleep: defaultSleep,
      ...opts,
    };
  }

  async send(request: HookRequest, signal?: AbortSignal): Promise<SendOutcome> {
    const { url, apiKey, timeoutMs, retries, fetchImpl, backoffMs, sleep, log } = this.opts;
    const body = JSON.stringify(request);
    const maxAttempts = retries + 1;
    let lastError = "unknown error";
    let lastStatus: number | undefined;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) return { kind: "aborted", attempts: attempt - 1 };
      const timeout = AbortSignal.timeout(timeoutMs);
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
      const started = Date.now();
      try {
        const res = await fetchImpl(url, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json", "x-api-key": apiKey },
          body,
          signal: combined,
        });
        lastStatus = res.status;
        const text = await res.text().catch(() => "");
        log?.(
          `${request.payload.hook_event_name} attempt ${attempt}: HTTP ${res.status} in ${Date.now() - started}ms`,
        );
        if (res.ok) {
          let json: unknown = undefined;
          if (text) {
            try {
              json = JSON.parse(text);
            } catch {
              json = text;
            }
          }
          return { kind: "verdict", verdict: parseVerdict(json), status: res.status, attempts: attempt };
        }
        lastError = `HTTP ${res.status}${text ? `: ${text.slice(0, 300)}` : ""}`;
        if (!isRetryableStatus(res.status)) {
          return { kind: "transport_error", error: lastError, status: res.status, attempts: attempt };
        }
      } catch (err) {
        if (signal?.aborted) return { kind: "aborted", attempts: attempt };
        lastError = timeout.aborted ? `timeout after ${timeoutMs}ms` : (err as Error)?.message || String(err);
        log?.(`${request.payload.hook_event_name} attempt ${attempt}: ${lastError}`);
      }
      if (attempt < maxAttempts) {
        const wait = backoffMs * 3 ** (attempt - 1);
        await sleep(wait + Math.floor(Math.random() * (wait / 2)), signal);
      }
    }
    return { kind: "transport_error", error: lastError, status: lastStatus, attempts: maxAttempts };
  }
}
