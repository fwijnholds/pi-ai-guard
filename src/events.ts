import type { IslandPayload } from "./client.ts";

type Part = { type: string; text?: string };

/** Join text parts of a Pi content array; non-text parts are summarised. */
export function joinText(content: readonly Part[] | undefined): string {
  if (!content) return "";
  const out: string[] = [];
  for (const p of content) {
    if (p.type === "text" && typeof p.text === "string") out.push(p.text);
    else if (p.type === "image") out.push("[image]");
  }
  return out.join("\n");
}

/** Truncate a string to at most maxBytes of UTF-8. */
export function truncateUtf8(text: string, maxBytes: number): { text: string; truncated: boolean } {
  const buf = Buffer.from(text, "utf8");
  if (buf.byteLength <= maxBytes) return { text, truncated: false };
  // Cut on a character boundary.
  let end = maxBytes;
  while (end > 0 && (buf[end]! & 0xc0) === 0x80) end--;
  return { text: buf.subarray(0, end).toString("utf8"), truncated: true };
}

export function userPromptSubmit(sessionId: string, prompt: string, maxBytes: number): IslandPayload {
  const t = truncateUtf8(prompt, maxBytes);
  return {
    session_id: sessionId,
    hook_event_name: "UserPromptSubmit",
    prompt: t.text,
    ...(t.truncated ? { truncated: true } : {}),
  };
}

export function preToolUse(
  sessionId: string,
  toolName: string,
  toolInput: Record<string, unknown>,
  toolUseId: string,
): IslandPayload {
  return {
    session_id: sessionId,
    hook_event_name: "PreToolUse",
    tool_name: toolName,
    tool_input: toolInput ?? {},
    tool_use_id: toolUseId,
  };
}

export function postToolUse(
  sessionId: string,
  toolName: string,
  toolInput: Record<string, unknown>,
  toolUseId: string,
  content: readonly Part[],
  isError: boolean,
  maxBytes: number,
): IslandPayload {
  const t = truncateUtf8(joinText(content), maxBytes);
  const tool_response: Record<string, unknown> = { content: t.text, is_error: isError };
  if (t.truncated) tool_response.truncated = true;
  return {
    session_id: sessionId,
    hook_event_name: "PostToolUse",
    tool_name: toolName,
    tool_input: toolInput ?? {},
    tool_response,
    tool_use_id: toolUseId,
  };
}

export function preModelResponse(sessionId: string, text: string, maxBytes: number): IslandPayload {
  const t = truncateUtf8(text, maxBytes);
  return {
    session_id: sessionId,
    hook_event_name: "PreModelResponse",
    last_assistant_message: t.text,
    ...(t.truncated ? { truncated: true } : {}),
  };
}
