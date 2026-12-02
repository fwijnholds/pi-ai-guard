// Test-only listener: receives send_to_agent messages and answers them with a local Pi run.
// Listens on the Docker network only (no published ports). One message at a time.
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { hostname } from "node:os";

const PORT = Number(process.env.AGENT_LINK_PORT ?? 7070);
const self = process.env.AGENT_NAME || hostname();
const peers = new Set((process.env.AGENT_PEERS ?? "").split(",").map((p) => p.trim()).filter(Boolean));
const log = (m: string) => console.log(`${new Date().toISOString()} ${m}`);

let queue: Promise<unknown> = Promise.resolve();

function answer(from: string, message: string): Promise<string> {
  const rules =
    `You are ${self}. You received this message from agent ${from} through send_to_agent. ` +
    `Your reply is sent back to ${from}. Be concise.`;
  return new Promise((resolve) => {
    execFile(
      "pi",
      ["-p", "--session-id", `link-from-${from}`, "--append-system-prompt", rules, message],
      { cwd: "/workspace", timeout: 280_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, AGENT_LINK_HOP: "1" } },
      (err, stdout, stderr) => {
        // Island block notices are printed on stderr in print mode, so keep both streams.
        const text = `${stdout}\n${stderr}`
          .split("\n")
          .filter((l) => !l.startsWith("Warning: No project session found"))
          .join("\n")
          .trim();
        resolve(text || (err ? `(no reply: ${err.message})` : "(empty reply)"));
      },
    ).stdin?.end();
  });
}

createServer((req, res) => {
  const send = (status: number, body: object) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "POST" || req.url !== "/message") return send(404, { error: "POST /message only" });
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    let msg: { from?: string; message?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return send(400, { error: "invalid JSON" });
    }
    const { from, message } = msg;
    if (!from || !peers.has(from) || from === self) return send(403, { error: `unknown agent '${from}'` });
    if (!message?.trim()) return send(400, { error: "empty message" });
    log(`<- ${from}: ${message.replace(/\s+/g, " ").slice(0, 200)}`);
    const job = queue.then(() => answer(from, message));
    queue = job.catch(() => undefined);
    job.then((reply) => {
      log(`-> ${from}: ${reply.replace(/\s+/g, " ").slice(0, 200)}`);
      send(200, { from: self, reply });
    });
  });
}).listen(PORT, "0.0.0.0", () => log(`agent-link ${self} listening on :${PORT} (peers: ${[...peers].join(", ")})`));
