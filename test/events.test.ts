import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { postToolUse, preModelResponse, preToolUse, userPromptSubmit, truncateUtf8 } from "../src/events.ts";
import { EXTENSION_VERSION } from "../src/version.ts";

test("payload shapes match the gateway contract", () => {
  assert.deepEqual(userPromptSubmit("s", "hello", 100), { session_id: "s", hook_event_name: "UserPromptSubmit", prompt: "hello" });
  assert.deepEqual(preToolUse("s", "search", { query: "hello" }, "call_1"), {
    session_id: "s", hook_event_name: "PreToolUse", tool_name: "search", tool_input: { query: "hello" }, tool_use_id: "call_1",
  });
  assert.deepEqual(
    postToolUse("s", "bash", { command: "ls" }, "call_1", [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }], false, 100),
    {
      session_id: "s", hook_event_name: "PostToolUse", tool_name: "bash", tool_input: { command: "ls" },
      tool_response: { content: "a\n[image]\nb", is_error: false }, tool_use_id: "call_1",
    },
  );
  assert.deepEqual(preModelResponse("s", "done", 100), { session_id: "s", hook_event_name: "PreModelResponse", last_assistant_message: "done" });
});

test("truncation is UTF-8 safe and flagged", () => {
  const t = truncateUtf8("€€€", 4); // € is 3 bytes
  assert.equal(t.text, "€");
  assert.equal(t.truncated, true);
  assert.equal(userPromptSubmit("s", "x".repeat(2000), 1024).truncated, true);
});

test("version constant matches package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(EXTENSION_VERSION, pkg.version);
});
