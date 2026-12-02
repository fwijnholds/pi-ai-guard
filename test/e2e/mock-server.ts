/**
 * Local mock for end-to-end tests (no real Island key or LLM needed).
 *   POST /hook                   → fake Island AI Guard Gateway. Blocks when the body contains a trigger.
 *   POST /v1/chat/completions    → fake OpenAI-compatible model (scripted by the prompt text).
 * Every gateway request is appended to $MOCK_LOG (JSONL).
 *
 * Run: node --experimental-strip-types test/e2e/mock-server.ts  (port $MOCK_PORT, default 8787)
 */
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";

const PORT = Number(process.env.MOCK_PORT ?? 8787);
const LOG = process.env.MOCK_LOG ?? "mock-gateway.jsonl";
const TRIGGERS = ["4111111111111111", "BLOCK_ME"];

function sse(res: import("node:http").ServerResponse, chunks: unknown[]) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const c of chunks) res.write(`data: ${JSON.stringify(c)}\n\n`);
  res.end("data: [DONE]\n\n");
}

const chunk = (delta: unknown, finish: string | null = null) => ({
  id: "mock", object: "chat.completion.chunk", created: 0, model: "mock-model",
  choices: [{ index: 0, delta, finish_reason: finish }],
});

createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url === "/hook") {
      const parsed = JSON.parse(body);
      appendFileSync(LOG, JSON.stringify({ headers: { "x-api-key": req.headers["x-api-key"] ? "<present>" : "<missing>" }, body: parsed }) + "\n");
      if (process.env.MOCK_GATEWAY_DOWN) { res.writeHead(503); return res.end(); }
      if (parsed.agent_type !== "pi-dev") { res.writeHead(400); return res.end('{"error":"bad agent_type"}'); }
      let hit = TRIGGERS.find((t) => JSON.stringify(parsed.payload).includes(t));
      // Tool-only rule: block PreToolUse for commands touching /etc/shadow (prompt text alone is fine).
      if (!hit && parsed.payload.hook_event_name === "PreToolUse" && String(parsed.payload.tool_input?.command ?? "").includes("/etc/shadow")) hit = "/etc/shadow";
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify(hit ? { action: "block", reason: `mock DLP rule matched (${hit})` } : { action: "allow" }));
    }
    if (req.url?.endsWith("/chat/completions")) {
      const r = JSON.parse(body);
      const msgs = r.messages as Array<{ role: string; content: unknown }>;
      const last = msgs[msgs.length - 1]!;
      const firstUser = JSON.stringify(msgs.find((m) => m.role === "user")?.content ?? "");
      if (last.role === "tool") {
        return sse(res, [chunk({ role: "assistant", content: "Tool finished: " }), chunk({ content: firstUser.includes("LEAK") ? "card 4111111111111111" : "all good." }), chunk({}, "stop")]);
      }
      const m = /RUN\[(.+?)\]/.exec(firstUser);
      if (m) {
        return sse(res, [
          chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call_e2e_1", type: "function", function: { name: "bash", arguments: JSON.stringify({ command: m[1] }) } }] }),
          chunk({}, "tool_calls"),
        ]);
      }
      return sse(res, [chunk({ role: "assistant", content: firstUser.includes("LEAK") ? "Here: 4111111111111111" : "Hello from the mock model." }), chunk({}, "stop")]);
    }
    res.writeHead(404); res.end();
  });
}).listen(PORT, "127.0.0.1", () => console.log(`mock listening on 127.0.0.1:${PORT}`));
