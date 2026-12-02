import { test } from "node:test";
import assert from "node:assert/strict";
import { Guard } from "../src/guard.ts";
import { loadConfig, type GuardConfig } from "../src/config.ts";
import type { IslandClient, SendOutcome } from "../src/client.ts";

const base = (o: Partial<GuardConfig> = {}): GuardConfig => ({
  ...loadConfig({ env: {}, home: "/nonexistent" }),
  apiKey: "test-key-not-real",
  ...o,
});
const user = { email: "user@example.com" };
const payload = { session_id: "s", hook_event_name: "UserPromptSubmit" as const, prompt: "hi" };

function fakeClient(outcome: SendOutcome) {
  return () => ({ send: async () => outcome }) as unknown as IslandClient;
}
const blockV: SendOutcome = { kind: "verdict", status: 200, attempts: 1, verdict: { decision: "block", reason: "PII" } };
const allowV: SendOutcome = { kind: "verdict", status: 200, attempts: 1, verdict: { decision: "allow" } };
const down: SendOutcome = { kind: "transport_error", error: "ECONNREFUSED", attempts: 3 };

test("enforce blocks on block verdict", async () => {
  const d = await new Guard(base(), user, fakeClient(blockV)).check(payload);
  assert.equal(d.block, true);
  assert.match(d.reason!, /Island AI Guard: PII/);
});

test("allow verdict passes", async () => {
  assert.equal((await new Guard(base(), user, fakeClient(allowV)).check(payload)).block, false);
});

test("monitor never blocks but warns", async () => {
  const d = await new Guard(base({ mode: "monitor" }), user, fakeClient(blockV)).check(payload);
  assert.equal(d.block, false);
  assert.match(d.warning!, /monitor/);
  const d2 = await new Guard(base({ mode: "monitor" }), user, fakeClient(down)).check(payload);
  assert.equal(d2.block, false);
});

test("fail-closed blocks on transport error, fail-open allows", async () => {
  assert.equal((await new Guard(base(), user, fakeClient(down)).check(payload)).block, true);
  const open = await new Guard(base({ failMode: "open" }), user, fakeClient(down)).check(payload);
  assert.equal(open.block, false);
  assert.match(open.warning!, /fail-open/);
});

test("missing key: fail-closed blocks, off mode does nothing", async () => {
  const g = new Guard(base({ apiKey: undefined }), user);
  assert.equal((await g.check(payload)).block, true);
  assert.equal((await new Guard(base({ mode: "off", apiKey: undefined }), user).check(payload)).block, false);
});

test("missing email counts as not configured", async () => {
  const g = new Guard(base(), { email: undefined }, fakeClient(allowV));
  const d = await g.check(payload);
  assert.equal(d.block, true);
  assert.match(d.reason!, /email/);
});

test("aborted never blocks", async () => {
  const d = await new Guard(base(), user, fakeClient({ kind: "aborted", attempts: 0 })).check(payload);
  assert.equal(d.block, false);
});
