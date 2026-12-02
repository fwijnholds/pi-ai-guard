import { test } from "node:test";
import assert from "node:assert/strict";
import { IslandClient, type HookRequest } from "../src/client.ts";

const req: HookRequest = {
  agent_type: "pi-dev",
  user_details: { email: "user@example.com" },
  payload: { session_id: "s1", hook_event_name: "PreToolUse", tool_name: "bash", tool_input: {}, tool_use_id: "c1" },
};

function mkClient(responses: Array<() => Promise<Response>>, retries = 2) {
  const calls: RequestInit[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    calls.push(init);
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    return next();
  }) as unknown as typeof fetch;
  const client = new IslandClient({
    url: "https://gw.example/hook",
    apiKey: "test-key-not-real",
    timeoutMs: 50,
    retries,
    fetchImpl,
    sleep: async () => {},
  });
  return { client, calls };
}

const json = (status: number, body: unknown) => async () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("sends headers and body, parses verdict", async () => {
  const { client, calls } = mkClient([json(200, { action: "block", reason: "DLP" })]);
  const o = await client.send(req);
  assert.equal(o.kind, "verdict");
  assert.equal(o.kind === "verdict" && o.verdict.decision, "block");
  const h = calls[0]!.headers as Record<string, string>;
  assert.equal(h["x-api-key"], "test-key-not-real");
  assert.equal(h["content-type"], "application/json");
  assert.deepEqual(JSON.parse(calls[0]!.body as string), req);
});

test("retries 5xx then succeeds", async () => {
  const { client, calls } = mkClient([json(503, {}), json(502, {}), json(200, {})]);
  const o = await client.send(req);
  assert.equal(o.kind, "verdict");
  assert.equal(calls.length, 3);
});

test("does not retry 400", async () => {
  const { client, calls } = mkClient([json(400, { error: "bad agent_type" }), json(200, {})]);
  const o = await client.send(req);
  assert.equal(o.kind, "transport_error");
  assert.equal(o.kind === "transport_error" && o.status, 400);
  assert.equal(calls.length, 1);
});

test("timeout is retried and reported", async () => {
  const hang = () =>
    new Promise<Response>((_, reject) => setTimeout(() => reject(new DOMException("t", "TimeoutError")), 80));
  const { client, calls } = mkClient([hang, hang], 1);
  const o = await client.send(req);
  assert.equal(o.kind, "transport_error");
  assert.match(o.kind === "transport_error" ? o.error : "", /timeout/);
  assert.equal(calls.length, 2);
});

test("user abort returns aborted, not error", async () => {
  const ac = new AbortController();
  ac.abort();
  const { client } = mkClient([json(200, {})]);
  const o = await client.send(req, ac.signal);
  assert.equal(o.kind, "aborted");
});
