import { IslandClient, AGENT_TYPE, type IslandPayload, type SendOutcome } from "./client.ts";
import type { GuardConfig } from "./config.ts";
import type { UserDetails } from "./identity.ts";

export interface GuardDecision {
  block: boolean;
  /** Message to show the user / model when blocked. */
  reason?: string;
  /** Non-blocking problem worth surfacing (fail-open, monitor-mode verdict, ...). */
  warning?: string;
  outcome?: SendOutcome;
}

export interface GuardStats {
  sent: number;
  blocked: number;
  failures: number;
  lastError?: string;
  lastOkAt?: number;
}

export const BLOCK_PREFIX = "Blocked by Island AI Guard";

export class Guard {
  readonly stats: GuardStats = { sent: 0, blocked: 0, failures: 0 };
  readonly config: GuardConfig;
  readonly user: Omit<UserDetails, "email"> & { email: string | undefined };
  private client: IslandClient | undefined;

  constructor(
    config: GuardConfig,
    user: Omit<UserDetails, "email"> & { email: string | undefined },
    clientFactory: (cfg: GuardConfig) => IslandClient | undefined = defaultClient,
  ) {
    this.config = config;
    this.user = user;
    this.client = clientFactory(config);
  }

  get enabled(): boolean {
    return this.config.mode !== "off";
  }

  get enforcing(): boolean {
    return this.config.mode === "enforce";
  }

  /** Why the guard cannot send events, if it cannot. */
  get configProblem(): string | undefined {
    if (!this.config.apiKey) return "ISLAND_API_KEY is not set";
    if (!this.user.email) return "no user email (set ISLAND_USER_EMAIL or git config --global user.email)";
    return undefined;
  }

  async check(payload: IslandPayload, signal?: AbortSignal): Promise<GuardDecision> {
    if (!this.enabled) return { block: false };

    const problem = this.configProblem;
    if (problem || !this.client) {
      const msg = `Island AI Guard not configured: ${problem ?? "client unavailable"}`;
      return this.failure(msg);
    }

    const outcome = await this.client.send(
      { agent_type: this.config.agentType || AGENT_TYPE, user_details: { ...this.user, email: this.user.email! }, payload },
      signal,
    );
    this.stats.sent++;

    switch (outcome.kind) {
      case "aborted":
        // User cancelled; the operation is being aborted anyway.
        return { block: false, outcome };
      case "transport_error":
        this.stats.failures++;
        this.stats.lastError = outcome.error;
        return { ...this.failure(`Island AI Guard unreachable (${outcome.error})`), outcome };
      case "verdict": {
        this.stats.lastOkAt = Date.now();
        if (outcome.verdict.decision !== "block") return { block: false, outcome };
        this.stats.blocked++;
        const reason = `${BLOCK_PREFIX}${outcome.verdict.reason ? `: ${outcome.verdict.reason}` : " (policy violation)"}`;
        if (!this.enforcing) return { block: false, warning: `[monitor] ${reason}`, outcome };
        return { block: true, reason, outcome };
      }
    }
  }

  private failure(msg: string): GuardDecision {
    if (this.enforcing && this.config.failMode === "closed") {
      return { block: true, reason: `${msg}. Blocked (fail-closed).` };
    }
    return { block: false, warning: `${msg}. Allowed (${this.enforcing ? "fail-open" : "monitor"}).` };
  }
}

function defaultClient(cfg: GuardConfig): IslandClient | undefined {
  if (!cfg.apiKey) return undefined;
  return new IslandClient({
    url: cfg.gatewayUrl,
    apiKey: cfg.apiKey,
    timeoutMs: cfg.timeoutMs,
    retries: cfg.retries,
    log: cfg.debug ? (m) => console.error(`[island-guard] ${m}`) : undefined,
  });
}
