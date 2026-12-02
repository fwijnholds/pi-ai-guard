/**
 * Island AI Guard extension for Pi.
 *
 * Forwards every AI interaction to the Island AI Guard Gateway for DLP / policy inspection:
 *   input        → UserPromptSubmit   (block: prompt is dropped)
 *   tool_call    → PreToolUse         (block: tool does not run, model sees the reason)
 *   tool_result  → PostToolUse        (block: output is redacted before the model sees it)
 *   message_end  → PreModelResponse   (block: assistant text is replaced in session + display)
 *
 * Configuration: env vars or ~/.pi/agent/island-guard.env (see README.md).
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { loadConfig, maskKey } from "./config.ts";
import { postToolUse, preModelResponse, preToolUse, userPromptSubmit, joinText } from "./events.ts";
import { Guard, type GuardDecision } from "./guard.ts";
import { resolveIdentity } from "./identity.ts";
import { EXTENSION_VERSION } from "./version.ts";

const STATUS_KEY = "island-guard";
const HOLD_PLACEHOLDER = "⏳ _Island AI Guard is inspecting this response…_";

export default function islandGuard(pi: ExtensionAPI) {
  let guard: Guard | undefined;
  /** Assistant responses currently awaiting a PreModelResponse verdict. */
  let pendingResponseChecks = 0;
  const warned = new Map<string, number>();

  function createGuard(): Guard {
    const config = loadConfig();
    const user = resolveIdentity({
      configuredEmail: config.userEmail,
      piVersion: PI_VERSION,
      extensionVersion: EXTENSION_VERSION,
    });
    return new Guard(config, user);
  }

  function getGuard(): Guard {
    guard ??= createGuard();
    return guard;
  }

  /** Notify at most once a minute per distinct message, so a flapping gateway does not spam the UI. */
  function warnOnce(ctx: ExtensionContext, msg: string, level: "warning" | "error" = "warning") {
    const now = Date.now();
    const last = warned.get(msg);
    if (last && now - last < 60_000) return;
    warned.set(msg, now);
    if (ctx.hasUI) ctx.ui.notify(msg, level);
    else console.error(`[island-guard] ${msg}`);
  }

  function updateStatus(ctx: ExtensionContext) {
    if (!ctx.hasUI) return;
    const g = getGuard();
    let text: string;
    if (!g.enabled) text = "🛡 Island: off";
    else if (g.configProblem) text = "🛡 Island: not configured";
    else if (g.stats.lastError) text = "🛡 Island: offline";
    else text = g.enforcing ? "🛡 Island" : "🛡 Island (monitor)";
    ctx.ui.setStatus(STATUS_KEY, text);
  }

  function handleDecision(ctx: ExtensionContext, d: GuardDecision) {
    if (d.warning) warnOnce(ctx, d.warning);
    if (d.outcome?.kind === "verdict") getGuard().stats.lastError = undefined;
    updateStatus(ctx);
  }

  function sessionId(ctx: ExtensionContext): string {
    try {
      return ctx.sessionManager.getSessionId() || "unknown-session";
    } catch {
      return "unknown-session";
    }
  }

  // ---------------------------------------------------------------- session lifecycle

  pi.on("session_start", async (_event, ctx) => {
    guard = createGuard();
    const g = guard;
    for (const w of g.config.warnings) warnOnce(ctx, `Island AI Guard config: ${w}`);
    if (g.enabled && g.configProblem) {
      const closed = g.enforcing && g.config.failMode === "closed";
      warnOnce(
        ctx,
        `Island AI Guard not configured: ${g.configProblem}.${closed ? " All prompts will be blocked (fail-closed)." : ""}`,
        closed ? "error" : "warning",
      );
    }
    updateStatus(ctx);
  });

  // ---------------------------------------------------------------- UserPromptSubmit

  pi.on("input", async (event, ctx) => {
    const g = getGuard();
    if (!g.enabled) return { action: "continue" };
    const text = event.text ?? "";
    if (!text.trim() && !event.images?.length) return { action: "continue" };

    const d = await g.check(userPromptSubmit(sessionId(ctx), text, g.config.maxContentBytes), ctx.signal);
    handleDecision(ctx, d);
    if (d.block) {
      if (ctx.hasUI) ctx.ui.notify(d.reason ?? "Blocked by Island AI Guard", "error");
      else console.error(`[island-guard] ${d.reason}`);
      return { action: "handled" };
    }
    return { action: "continue" };
  });

  // ---------------------------------------------------------------- PreToolUse

  pi.on("tool_call", async (event, ctx) => {
    const g = getGuard();
    if (!g.enabled) return;
    const d = await g.check(
      preToolUse(sessionId(ctx), event.toolName, (event.input ?? {}) as Record<string, unknown>, event.toolCallId),
      ctx.signal,
    );
    handleDecision(ctx, d);
    if (d.block) return { block: true, reason: d.reason };
    return undefined;
  });

  // ---------------------------------------------------------------- PostToolUse

  pi.on("tool_result", async (event, ctx) => {
    const g = getGuard();
    if (!g.enabled) return;
    const d = await g.check(
      postToolUse(
        sessionId(ctx),
        event.toolName,
        event.input ?? {},
        event.toolCallId,
        event.content ?? [],
        event.isError,
        g.config.maxContentBytes,
      ),
      ctx.signal,
    );
    handleDecision(ctx, d);
    if (d.block) {
      return {
        content: [{ type: "text", text: `[Tool output redacted] ${d.reason}` }],
        isError: true,
      };
    }
    return undefined;
  });

  // ---------------------------------------------------------------- PreModelResponse

  pi.on("message_end", async (event, ctx) => {
    const g = getGuard();
    if (!g.enabled) return;
    const msg = event.message as { role?: string; content?: unknown; stopReason?: string };
    if (msg.role !== "assistant" || !Array.isArray(msg.content)) return;
    if (msg.stopReason === "aborted") return;
    const parts = msg.content as Array<{ type: string; text?: string }>;
    const text = joinText(parts.filter((p) => p.type === "text"));
    if (!text.trim()) return;

    pendingResponseChecks++;
    let d: GuardDecision;
    try {
      d = await g.check(preModelResponse(sessionId(ctx), text, g.config.maxContentBytes), ctx.signal);
    } finally {
      pendingResponseChecks--;
    }
    handleDecision(ctx, d);
    if (!d.block) return;

    if (ctx.hasUI) ctx.ui.notify(d.reason ?? "Blocked by Island AI Guard", "error");
    // Drop text and thinking; keep tool calls (each is inspected separately via PreToolUse).
    const kept = parts.filter((p) => p.type !== "text" && p.type !== "thinking");
    return {
      message: {
        ...(event.message as object),
        content: [{ type: "text", text: `🛡 **Response withheld.** ${d.reason}` }, ...kept],
      } as typeof event.message,
    };
  });

  // ---------------------------------------------------------------- hold streamed text (TUI only)

  pi.registerMarkdownTransformer(
    (markdown, info) => {
      const g = guard;
      if (!g || !g.enabled || !g.enforcing || !g.config.holdStream) return markdown;
      const live = info.messageId === undefined;
      if (live && (info.isStreaming || pendingResponseChecks > 0)) return HOLD_PLACEHOLDER;
      return markdown;
    },
    { messageTypes: ["assistant"] },
  );

  // ---------------------------------------------------------------- /island-guard command

  pi.registerCommand("island-guard", {
    description: "Island AI Guard: status | test | reload",
    handler: async (args, ctx) => {
      const sub = (args || "status").trim().split(/\s+/)[0];
      const say = (m: string, level: "info" | "warning" | "error" = "info") =>
        ctx.hasUI ? ctx.ui.notify(m, level) : console.log(m);

      if (sub === "reload") {
        guard = createGuard();
        updateStatus(ctx);
        say("Island AI Guard configuration reloaded.");
        return;
      }

      const g = getGuard();
      if (sub === "test") {
        if (g.configProblem) return say(`Not configured: ${g.configProblem}`, "error");
        const probe = new Guard({ ...g.config, mode: "enforce", failMode: "closed" }, g.user);
        const d = await probe.check(
          userPromptSubmit(sessionId(ctx), "Island AI Guard connectivity test from Pi.", 1024),
          ctx.signal,
        );
        const o = d.outcome;
        if (o?.kind === "verdict") {
          say(`Island AI Guard OK: HTTP ${o.status}, verdict ${o.verdict.decision} (${o.attempts} attempt(s)).`);
        } else if (o?.kind === "transport_error") {
          say(`Island AI Guard FAILED: ${o.error}`, "error");
        } else {
          say(`Island AI Guard test did not complete.`, "warning");
        }
        return;
      }

      const c = g.config;
      const lines = [
        `Island AI Guard v${EXTENSION_VERSION} (pi ${PI_VERSION})`,
        `mode: ${c.mode}   fail mode: ${c.failMode}   hold stream: ${c.holdStream}`,
        `gateway: ${safeHost(c.gatewayUrl)}   api key: ${maskKey(c.apiKey)}`,
        `user: ${g.user.email ?? "(unknown)"}   host: ${g.user.hostname ?? "?"}`,
        `env files: ${c.loadedFiles.length ? c.loadedFiles.join(", ") : "(none)"}`,
        `events sent: ${g.stats.sent}   blocked: ${g.stats.blocked}   failures: ${g.stats.failures}`,
        ...(g.stats.lastError ? [`last error: ${g.stats.lastError}`] : []),
        ...(g.configProblem ? [`PROBLEM: ${g.configProblem}`] : []),
        ...c.warnings.map((w) => `warning: ${w}`),
      ];
      say(lines.join("\n"), g.configProblem ? "warning" : "info");
    },
  });
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
