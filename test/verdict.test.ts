import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVerdict } from "../src/verdict.ts";

test("allow shapes", () => {
  for (const b of [undefined, null, "", {}, { action: "allow" }, { allowed: true }, { decision: "approve" }, [1]]) {
    assert.equal(parseVerdict(b).decision, "allow", JSON.stringify(b));
  }
});

test("real gateway shape (observed 2026-12-02)", () => {
  assert.equal(parseVerdict({ decision: "allow", verdict: "allow" }).decision, "allow");
  assert.equal(parseVerdict({ decision: "block", verdict: "block", reason: "PII" }).decision, "block");
});

test("block shapes with reasons", () => {
  const cases: Array<[unknown, string | undefined]> = [
    [{ action: "block", reason: "PII" }, "PII"],
    [{ decision: "deny", message: "secret" }, "secret"],
    [{ verdict: "BLOCKED" }, undefined],
    [{ allowed: false, reason: "r" }, "r"],
    [{ blocked: true }, undefined],
    [{ continue: false, stopReason: "dlp" }, "dlp"],
    [{ hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "card number" } }, "card number"],
    [{ data: { action: "block" }, message: "outer" }, "outer"],
  ];
  for (const [body, reason] of cases) {
    const v = parseVerdict(body);
    assert.equal(v.decision, "block", JSON.stringify(body));
    assert.equal(v.reason, reason, JSON.stringify(body));
  }
});
