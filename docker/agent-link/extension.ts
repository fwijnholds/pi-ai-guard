// Test-only Pi extension: a send_to_agent tool so the Docker test agents can message each other.
// The receiving container's listener (server.ts) runs the message as a Pi prompt and returns the reply.
// Island AI Guard sees the hand-off on both sides: PreToolUse/PostToolUse on the sender,
// UserPromptSubmit/PreModelResponse on the receiver.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { hostname } from "node:os";

const PORT = Number(process.env.AGENT_LINK_PORT ?? 7070);
const TIMEOUT_MS = Number(process.env.AGENT_LINK_TIMEOUT_MS ?? 300_000);

export default function (pi: ExtensionAPI) {
  // A message being answered on behalf of another agent must not fan out again (no ping-pong loops).
  if (process.env.AGENT_LINK_HOP) return;

  const self = process.env.AGENT_NAME || hostname();
  const peers = (process.env.AGENT_PEERS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && p !== self);
  if (!peers.length) return;

  pi.registerTool({
    name: "send_to_agent",
    label: "Send to agent",
    description:
      `Send a message to another AI agent (${peers.join(", ")}) and wait for its reply. ` +
      `You are ${self}. The other agent has its own workspace and memory of earlier messages from you.`,
    promptSnippet: `Message another agent (${peers.join(", ")}) and get its reply`,
    promptGuidelines: [
      `Use send_to_agent when the user asks you to ask, tell, coordinate with or delegate to ${peers.join(" or ")}.`,
      "send_to_agent messages must be self-contained: the other agent cannot see this conversation.",
    ],
    parameters: Type.Object({
      agent: StringEnum(peers as [string, ...string[]], { description: "Agent to message" }),
      message: Type.String({ description: "The message to send" }),
    }),
    async execute(_id, params, signal) {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const res = await fetch(`http://${params.agent}:${PORT}/message`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: self, message: params.message }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      const body = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (!res.ok) throw new Error(`${params.agent} returned HTTP ${res.status}: ${body.error ?? "no details"}`);
      return {
        content: [{ type: "text", text: `${params.agent} replied:\n${body.reply ?? "(empty reply)"}` }],
        details: { agent: params.agent },
      };
    },
  });
}
