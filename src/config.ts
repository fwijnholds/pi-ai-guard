import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const DEFAULT_GATEWAY_URL =
  "https://api-eu-central-1.island.io/services/ai-guard-gateway/api/v1/AiGuardGateway/agent/hook";

export type GuardMode = "enforce" | "monitor" | "off";
export type FailMode = "closed" | "open";

export interface GuardConfig {
  apiKey: string | undefined;
  gatewayUrl: string;
  agentType: string;
  userEmail: string | undefined;
  mode: GuardMode;
  failMode: FailMode;
  timeoutMs: number;
  retries: number;
  holdStream: boolean;
  maxContentBytes: number;
  debug: boolean;
  /** Env files that were found and read, in precedence order (lowest first). */
  loadedFiles: string[];
  /** Human-readable configuration problems (invalid values are replaced by defaults). */
  warnings: string[];
}

/** Parse a dotenv-style file: KEY=VALUE, optional `export`, quotes, `#` comments. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1]!;
    let value = m[2]!;
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0]!;
      const end = value.indexOf(quote, 1);
      value = end === -1 ? value.slice(1) : value.slice(1, end);
      if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\"/g, '"');
    } else {
      const hash = value.search(/\s#/);
      if (hash !== -1) value = value.slice(0, hash);
      value = value.trim();
    }
    out[key] = value;
  }
  return out;
}

export function defaultEnvFilePath(home = homedir()): string {
  const agentDir = process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent");
  return join(agentDir, "island-guard.env");
}

function readEnv(path: string): Record<string, string> | undefined {
  try {
    if (!existsSync(path)) return undefined;
    return parseEnvFile(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function parseIntSetting(
  raw: string | undefined,
  name: string,
  def: number,
  min: number,
  max: number,
  warnings: string[],
): number {
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    warnings.push(`${name}=${raw} is invalid (expected integer ${min}-${max}); using ${def}`);
    return def;
  }
  return n;
}

function parseBool(raw: string | undefined, def: boolean): boolean {
  if (raw === undefined || raw === "") return def;
  return /^(1|true|yes|on)$/i.test(raw);
}

function parseEnum<T extends string>(
  raw: string | undefined,
  name: string,
  allowed: readonly T[],
  def: T,
  warnings: string[],
): T {
  if (raw === undefined || raw === "") return def;
  const v = raw.toLowerCase() as T;
  if (allowed.includes(v)) return v;
  warnings.push(`${name}=${raw} is invalid (expected ${allowed.join("|")}); using ${def}`);
  return def;
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
}

/**
 * Precedence (highest first): process env → $ISLAND_GUARD_ENV_FILE → ~/.pi/agent/island-guard.env.
 */
export function loadConfig(opts: LoadConfigOptions = {}): GuardConfig {
  const env = opts.env ?? process.env;
  const warnings: string[] = [];
  const loadedFiles: string[] = [];
  const merged: Record<string, string | undefined> = {};

  const files = [defaultEnvFilePath(opts.home)];
  if (env.ISLAND_GUARD_ENV_FILE) files.push(env.ISLAND_GUARD_ENV_FILE);
  for (const f of files) {
    const parsed = readEnv(f);
    if (parsed) {
      loadedFiles.push(f);
      Object.assign(merged, parsed);
    } else if (f === env.ISLAND_GUARD_ENV_FILE) {
      warnings.push(`ISLAND_GUARD_ENV_FILE=${f} not found or unreadable`);
    }
  }
  for (const [k, v] of Object.entries(env)) {
    if (k.startsWith("ISLAND_") && v !== undefined && v !== "") merged[k] = v;
  }

  const gatewayUrl = merged.ISLAND_GATEWAY_URL || DEFAULT_GATEWAY_URL;
  try {
    const u = new URL(gatewayUrl);
    if (u.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) {
      warnings.push(`ISLAND_GATEWAY_URL uses ${u.protocol}; only https (or localhost for testing) is recommended`);
    }
  } catch {
    warnings.push(`ISLAND_GATEWAY_URL=${gatewayUrl} is not a valid URL`);
  }

  return {
    apiKey: merged.ISLAND_API_KEY?.trim() || undefined,
    gatewayUrl,
    agentType: merged.ISLAND_AGENT_TYPE?.trim() || "dev-pi",
    userEmail: merged.ISLAND_USER_EMAIL?.trim() || undefined,
    mode: parseEnum(merged.ISLAND_MODE, "ISLAND_MODE", ["enforce", "monitor", "off"] as const, "enforce", warnings),
    failMode: parseEnum(merged.ISLAND_FAIL_MODE, "ISLAND_FAIL_MODE", ["closed", "open"] as const, "closed", warnings),
    timeoutMs: parseIntSetting(merged.ISLAND_TIMEOUT_MS, "ISLAND_TIMEOUT_MS", 5000, 100, 120_000, warnings),
    retries: parseIntSetting(merged.ISLAND_RETRIES, "ISLAND_RETRIES", 2, 0, 10, warnings),
    holdStream: parseBool(merged.ISLAND_HOLD_STREAM, true),
    maxContentBytes: parseIntSetting(
      merged.ISLAND_MAX_CONTENT_BYTES,
      "ISLAND_MAX_CONTENT_BYTES",
      1_048_576,
      1024,
      50 * 1_048_576,
      warnings,
    ),
    debug: parseBool(merged.ISLAND_DEBUG, false),
    loadedFiles,
    warnings,
  };
}

export function maskKey(key: string | undefined): string {
  if (!key) return "(not set)";
  if (key.length <= 8) return "****";
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
