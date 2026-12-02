import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, parseEnvFile, maskKey, DEFAULT_GATEWAY_URL } from "../src/config.ts";

test("parseEnvFile handles comments, quotes, export", () => {
  const r = parseEnvFile(`# c\nexport A=1\nB="two words" # x\nC='q#v'\nD=plain # trailing\n\nbad line\n`);
  assert.deepEqual(r, { A: "1", B: "two words", C: "q#v", D: "plain" });
});

function fakeHome(content?: string): string {
  const home = mkdtempSync(join(tmpdir(), "ig-"));
  if (content !== undefined) {
    mkdirSync(join(home, ".pi", "agent"), { recursive: true });
    writeFileSync(join(home, ".pi", "agent", "island-guard.env"), content);
  }
  return home;
}

test("defaults", () => {
  const c = loadConfig({ env: {}, home: fakeHome() });
  assert.equal(c.apiKey, undefined);
  assert.equal(c.gatewayUrl, DEFAULT_GATEWAY_URL);
  assert.equal(c.mode, "enforce");
  assert.equal(c.failMode, "closed");
  assert.equal(c.timeoutMs, 5000);
  assert.equal(c.retries, 2);
  assert.equal(c.holdStream, true);
});

test("precedence: process env > ISLAND_GUARD_ENV_FILE > default file", () => {
  const home = fakeHome("ISLAND_API_KEY=from-default\nISLAND_MODE=monitor\nISLAND_RETRIES=5\n");
  const extra = join(home, "extra.env");
  writeFileSync(extra, "ISLAND_API_KEY=from-extra\nISLAND_RETRIES=3\n");
  const c = loadConfig({ env: { ISLAND_GUARD_ENV_FILE: extra, ISLAND_RETRIES: "1" }, home });
  assert.equal(c.apiKey, "from-extra");
  assert.equal(c.mode, "monitor");
  assert.equal(c.retries, 1);
  assert.equal(c.loadedFiles.length, 2);
});

test("invalid values fall back with warnings", () => {
  const c = loadConfig({ env: { ISLAND_MODE: "yolo", ISLAND_TIMEOUT_MS: "abc" }, home: fakeHome() });
  assert.equal(c.mode, "enforce");
  assert.equal(c.timeoutMs, 5000);
  assert.equal(c.warnings.length, 2);
});

test("maskKey never reveals the full key", () => {
  assert.equal(maskKey(undefined), "(not set)");
  assert.equal(maskKey("short"), "****");
  assert.equal(maskKey("abcdefghijklmnop"), "abcd…mnop");
});
