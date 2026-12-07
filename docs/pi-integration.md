# Integrating Island AI Guard with Pi

This guide explains how the extension plugs into [Pi](https://pi.dev): how Pi loads it, which Pi hooks it uses, what it sends to the Island AI Guard Gateway, and what happens when Island blocks something. For installation and configuration, see the [README](../README.md).

## How Pi loads the extension

The repository is a **Pi package**. `package.json` declares the entry point:

```json
"keywords": ["pi-package"],
"pi": { "extensions": ["./src/index.ts"] }
```

Pi loads `src/index.ts` in its own process as TypeScript, without a build step. The file's default export is a factory, `islandGuard(pi: ExtensionAPI)`, which registers event handlers, a command and a markdown transformer. The extension has no runtime dependencies. It uses Node's `fetch` and imports only Pi's types and `VERSION` from `@earendil-works/pi-coding-agent`, which is a peer dependency that Pi itself provides.

### Ways to load it

| Method | Command | Recorded in |
|---|---|---|
| From GitHub, tracking `main` | `pi install git:github.com/fwijnholds/pi-ai-guard` | `~/.pi/agent/settings.json` → `packages` |
| From a local checkout | `pi install /path/to/pi-ai-guard` | `~/.pi/agent/settings.json` → `packages` |
| For one project only | `pi install <source> -l` | `.pi/settings.json` in that project |
| For one run, without installing | `pi -e /path/to/pi-ai-guard/src/index.ts` | nothing |

`scripts/install.sh` uses the first method, writes the env file and runs a gateway test. `pi list` shows what is installed, `pi update --extensions` updates it, and `pi remove <source>` removes it.

## Lifecycle

1. **`session_start`:** builds a `Guard` from the configuration (environment, then env files) and the user identity. It warns once about configuration problems and sets the footer status. This runs again on `/new`, `/resume` and `/fork`, so each session picks up the current configuration.
2. **On each turn:** the four hooks below send one gateway request each. The hook waits for the verdict before Pi continues.
3. **`/island-guard reload`:** rebuilds the `Guard` without restarting Pi.

The `Guard` keeps counters (sent, blocked, failures, last error), which `/island-guard status` shows.

## Hook mapping

| Pi event | Island event | Sent when | On block, the handler returns | Effect in Pi |
|---|---|---|---|---|
| `input` | `UserPromptSubmit` | The user submits a prompt (empty prompts without images are skipped) | `{ action: "handled" }` | The prompt never reaches the model. The user sees the reason |
| `tool_call` | `PreToolUse` | Before any tool runs, built-in or from an extension | `{ block: true, reason }` | The tool does not run. The model gets the reason as the tool result |
| `tool_result` | `PostToolUse` | After a tool returns, before the model sees the output | `{ content: [redaction notice], isError: true }` | The output is replaced before it is stored in the session or sent to the model |
| `message_end` (assistant, with text) | `PreModelResponse` | When an assistant message is complete. Aborted messages and messages without text are skipped | `{ message }` with the text and thinking replaced | The session and screen show "Response withheld". Tool calls in the same message are kept, because each one is checked separately through `PreToolUse` |

When the verdict is allow, each handler returns `continue` or nothing, and Pi carries on unchanged.

Every handler passes `ctx.signal` to the request. When the user presses Esc, the request is cancelled and the cancellation is not counted as a block.

## Request format

Each hook sends one `POST` to `ISLAND_GATEWAY_URL` with the header `x-api-key: <ISLAND_API_KEY>` and this body:

```json
{
  "agent_type": "dev-pi",
  "user_details": {
    "email": "user@company.com",
    "os_username": "jdoe",
    "hostname": "jdoe-mbp",
    "client_platform": "darwin",
    "client_version": "pi/1.7.0 island-guard/1.0.1"
  },
  "payload": { "session_id": "…", "hook_event_name": "PreToolUse", "…": "…" }
}
```

`payload` for each event (built in `src/events.ts`):

| `hook_event_name` | Fields |
|---|---|
| `UserPromptSubmit` | `prompt` |
| `PreToolUse` | `tool_name`, `tool_input`, `tool_use_id` |
| `PostToolUse` | `tool_name`, `tool_input`, `tool_use_id`, `tool_response: { content, is_error }` |
| `PreModelResponse` | `last_assistant_message` |

- `session_id` is the Pi session id.
- `tool_use_id` is Pi's `toolCallId`, so a `PreToolUse` and its `PostToolUse` share it.
- Text longer than `ISLAND_MAX_CONTENT_BYTES` is cut on a UTF-8 character boundary and sent with `truncated: true`.
- Images are sent as the text `[image]`. Thinking blocks are not sent.

## Verdicts and the decision matrix

The gateway answers allow with `{"decision":"allow","verdict":"allow"}`. `src/verdict.ts` reads that shape and several alternatives (see Known limitations in the README).

What the extension does depends on the mode and the fail mode:

| Gateway result | `enforce` + `closed` (default) | `enforce` + `open` | `monitor` |
|---|---|---|---|
| Allow | Continue | Continue | Continue |
| Block | **Block** | **Block** | Continue, with a `[monitor]` warning |
| No verdict (unreachable, timeout, non-2xx, missing key or email) | **Block** (fail-closed) | Continue, with a warning | Continue, with a warning |
| Cancelled by the user (Esc) | Not a block | Not a block | Not a block |

`ISLAND_MODE=off` sends nothing: the handlers return straight away.

Network errors, timeouts, 408, 429 and 5xx are retried `ISLAND_RETRIES` times, with backoff. Other 4xx responses, such as a wrong agent type or key, fail at once.

## User interface integration

| Pi API | Used for |
|---|---|
| `ctx.ui.setStatus("island-guard", …)` | Footer: `🛡 Island`, `🛡 Island (monitor)`, `🛡 Island: offline`, `🛡 Island: not configured`, `🛡 Island: off` |
| `ctx.ui.notify` | Block reasons and warnings. A repeated warning is shown at most once a minute |
| `pi.registerCommand("island-guard")` | `/island-guard status`, `test` and `reload` |
| `pi.registerMarkdownTransformer` | Holds streamed assistant text in the TUI. A placeholder is shown until the `PreModelResponse` verdict arrives (`ISLAND_HOLD_STREAM`) |

Every UI call checks `ctx.hasUI` first. Without a UI, messages go to stderr prefixed with `[island-guard]`.

## Headless use

The same hooks run in `pi -p` and `--mode json`, so scripted and CI agents are inspected the same way. There are two differences:

- There is no footer and no streaming hold. In `-p` and `--mode json`, assistant text is written to stdout as it streams, before `PreModelResponse` returns. The session still stores the replaced message.
- `/island-guard test` works headless: `pi -p "/island-guard test" </dev/null`.

For CI, pass `ISLAND_API_KEY` and `ISLAND_USER_EMAIL` as secret environment variables instead of writing the env file.

## Working with other extensions

The guard inspects every tool call through `tool_call` and `tool_result`. That includes tools registered by other extensions, such as MCP bridges or custom tools. Other extensions do not need any changes.

Two things to know:

- **Prompts from extensions.** A prompt that another extension sends with `pi.sendUserMessage` also goes through `input`, and so through `UserPromptSubmit`.
- **Other handlers on the same events.** If another extension changes tool output or messages in the same events, the order in which Pi runs the handlers decides what Island sees. Test the combination you deploy.

## Enforcement boundaries

The extension runs inside Pi on the user's machine. A user who controls that machine can bypass it, for example with `pi --no-extensions` (`-ne`), by removing the package, or by setting `ISLAND_MODE=off`. Use it to give visibility and guardrails to agents that are meant to be governed. Where bypass must be prevented, also control the machine or container configuration, for example with managed settings, a locked-down image, or network egress rules that only allow the model provider through an inspected path.

## Building a similar integration

To connect another Pi-based tool to Island in the same way:

1. Make a Pi package: add `"pi": { "extensions": ["./src/index.ts"] }` to `package.json`, and list `@earendil-works/pi-coding-agent` as a peer dependency.
2. In the factory, subscribe to `input`, `tool_call`, `tool_result` and `message_end`. Return the block shapes from the hook mapping table.
3. Send one request per event, in the format above, with the `agent_type` your Island integration is registered for.
4. Decide what happens with no verdict (fail-closed or fail-open), and pass `ctx.signal` so that Esc cancels the request.
