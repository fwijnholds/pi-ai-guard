export interface Verdict {
  decision: "allow" | "block";
  reason?: string;
  /** Raw response body, kept for debugging. */
  raw?: unknown;
}

const BLOCK_WORDS = new Set(["block", "blocked", "deny", "denied", "reject", "rejected", "disallow", "forbid"]);

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function decide(obj: Record<string, unknown>): "allow" | "block" | undefined {
  for (const k of ["action", "decision", "verdict", "result", "status", "permissionDecision", "permission_decision"]) {
    const v = obj[k];
    if (typeof v === "string" && BLOCK_WORDS.has(v.toLowerCase())) return "block";
  }
  if (obj.allowed === false || obj.allow === false) return "block";
  if (obj.blocked === true || obj.block === true || obj.continue === false) return "block";
  return undefined;
}

/**
 * Tolerant parser for the AI Guard verdict. The gateway contract only says "a JSON verdict",
 * so we recognise common shapes at the top level and one level down
 * (e.g. `hookSpecificOutput`, `verdict`, `data`, `result`). Unrecognised 2xx bodies mean allow.
 */
export function parseVerdict(body: unknown): Verdict {
  const top = asRecord(body);
  if (!top) return { decision: "allow", raw: body };

  const candidates: Record<string, unknown>[] = [top];
  for (const k of ["hookSpecificOutput", "verdict", "data", "result", "response"]) {
    const nested = asRecord(top[k]);
    if (nested) candidates.push(nested);
  }

  for (const c of candidates) {
    if (decide(c) === "block") {
      const reason =
        pickString(c, ["reason", "message", "stopReason", "permissionDecisionReason", "block_reason", "description"]) ??
        pickString(top, ["reason", "message", "stopReason", "permissionDecisionReason", "block_reason", "description"]);
      return { decision: "block", reason, raw: body };
    }
  }
  return { decision: "allow", raw: body };
}
