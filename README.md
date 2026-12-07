# Island AI Guard for Pi

A [Pi](https://pi.dev) coding-agent extension that sends every AI interaction to the **Island AI Guard Gateway** for DLP and policy inspection, and blocks whatever Island denies.

| Pi hook | Island event | When Island blocks |
|---|---|---|
| `input` | `UserPromptSubmit` | The prompt is dropped before it reaches the model |
| `tool_call` | `PreToolUse` | The tool does not run. The model gets the block reason as the tool result |
| `tool_result` | `PostToolUse` | The tool output is replaced with a redaction notice before the model or session sees it |
| `message_end` (assistant text) | `PreModelResponse` | The assistant text (and its thinking) is replaced with a "Response withheld" notice in the session and on screen |

`tool_use_id` is Pi's `toolCallId`, so a PreToolUse and its PostToolUse share it. `session_id` is the Pi session id. `agent_type` is `dev-pi` (the type the Island integration is registered for; override with `ISLAND_AGENT_TYPE`).

## Requirements

- Pi 1.7 or later (`npm install -g @earendil-works/pi-coding-agent`), on Node.js 22.19 or later
- git, and read access to this repository (see below)
- An Island AI Guard API key, and an Island integration for Pi (agent type `dev-pi`)

## Install (one machine)

```bash
git clone https://github.com/fwijnholds/pi-ai-guard.git
cd pi-ai-guard
ISLAND_API_KEY=<key> ./scripts/install.sh --email you@company.com
```

The script:
1. runs `pi install git:github.com/fwijnholds/pi-ai-guard` (tracks `main`)
2. writes `~/.pi/agent/island-guard.env` with mode `600`, and keeps an existing key unless `--force` is given
3. runs `/island-guard test` against the gateway and fails if the gateway isn't reachable

The repository is private, so each machine needs git read access to `fwijnholds/pi-ai-guard` on GitHub: the user's own GitHub credentials (`gh auth login` then `gh auth setup-git`), or a **fine-grained personal access token** limited to this repository with read-only `Contents` permission. Store a token in a git credential helper for `github.com` (for example `git credential approve`, or the macOS keychain), never in a URL or script, so it stays out of the repo and shell history.

Options: `--key-file <path>` (keeps the key out of shell history), `--ref <branch|tag|commit>` (pin instead of tracking `main`), `--source <path>` (install from a local checkout instead of GitHub, for machines without GitHub access), `--email`, `--force`, `--skip-test`.

### Update and remove

```bash
pi update git:github.com/fwijnholds/pi-ai-guard      # pull the latest main (or: pi update --extensions)
pi remove git:github.com/fwijnholds/pi-ai-guard      # uninstall
```

After an update Pi shows the new [CHANGELOG](CHANGELOG.md) entries on its next start. Removing the package leaves `~/.pi/agent/island-guard.env` in place; delete it yourself if you no longer need the key on that machine.

### Fleet rollout (10+ agents)
- **Workstations:** push `install.sh` through MDM, SSH or Ansible, with `ISLAND_API_KEY` taken from your secret store. Machines track `main`: run `pi update --extensions` (or rerun the script) to pick up the latest. Anything merged to `main` reaches every machine on its next update, so review changes before merging.
- **Headless / CI agents:** skip the env file. Inject `ISLAND_API_KEY` and `ISLAND_USER_EMAIL` as secret environment variables and add the package with `pi install`.
- **Check a machine:** run `pi`, then `/island-guard status`. The footer shows `🛡 Island`, `🛡 Island: offline`, or `🛡 Island: not configured`.

## Configuration

Precedence, highest first: process environment, then `$ISLAND_GUARD_ENV_FILE`, then `~/.pi/agent/island-guard.env` (or `$PI_CODING_AGENT_DIR/island-guard.env`). See [`island-guard.env.example`](island-guard.env.example).

| Variable | Default | Meaning |
|---|---|---|
| `ISLAND_API_KEY` | **required** | Sent as `x-api-key`. Never logged; shown masked in `/island-guard status` |
| `ISLAND_USER_EMAIL` | `git config --global user.email` | `user_details.email`. Required |
| `ISLAND_GATEWAY_URL` | eu-central-1 hook URL | Override for another region or staging |
| `ISLAND_AGENT_TYPE` | `dev-pi` | `agent_type` sent to the gateway; must match the Island integration |
| `ISLAND_MODE` | `enforce` | `enforce` blocks on deny. `monitor` sends events but never blocks. `off` sends nothing |
| `ISLAND_FAIL_MODE` | `closed` | What happens with no verdict (unreachable, timeout, non-2xx, missing key or email). `closed` blocks; `open` allows with a warning |
| `ISLAND_TIMEOUT_MS` | `5000` | Timeout per attempt |
| `ISLAND_RETRIES` | `2` | Retries on network errors, timeouts, 408, 429 and 5xx, with exponential backoff and jitter. Other 4xx responses are not retried |
| `ISLAND_HOLD_STREAM` | `true` | In the TUI, shows a placeholder instead of streamed assistant text until the verdict arrives |
| `ISLAND_MAX_CONTENT_BYTES` | `1048576` | Prompts, tool output and responses longer than this are truncated and sent with `truncated: true` |
| `ISLAND_DEBUG` | `false` | Logs attempt status and timing to stderr. Payloads are never logged |

`user_details` also carries `os_username`, `hostname`, `client_platform` and `client_version` (`pi/<ver> island-guard/<ver>`).

## Commands

Run these inside Pi:

- `/island-guard status`: shows mode, gateway, masked key, user, and sent/blocked/failure counters
- `/island-guard test`: sends a benign event and reports the HTTP status and verdict
- `/island-guard reload`: re-reads the env file without restarting Pi

## Architecture

For how the extension plugs into Pi (loading, lifecycle, hook mapping, request format, decision matrix, headless use, other extensions, enforcement boundaries), see [docs/pi-integration.md](docs/pi-integration.md).

```
src/index.ts     Pi extension factory: wires hooks, markdown hold-back, /island-guard, footer status
src/guard.ts     Policy: mode (enforce/monitor/off) × fail mode (closed/open) → block | allow(+warning)
src/client.ts    HTTP client: one POST per event, per-attempt timeout, retries, Esc-aware abort
src/verdict.ts   Tolerant verdict parser → allow | block + reason
src/events.ts    Pure builders: Pi event → Island payload (exact gateway field names)
src/config.ts    Env-file parser and layered config loader
src/identity.ts  user_details resolution
```

Design choices:
- **TypeScript, not Rust.** Pi loads extensions in-process as TypeScript through jiti, and it has no native plugin interface. A Rust sidecar would mean a process spawn per event and a build for each OS. The extension has **zero runtime dependencies** (Node's `fetch`) and no build step.
- **Fail-closed by default.** A missing key or email, or an unreachable gateway, blocks the action in `enforce` mode. A cancelled request (Esc) never counts as a block.
- **The gate sits at the last point Pi allows it.** Blocked tool output and responses are replaced before they are persisted or sent to the model again.

## Known limitations
- **Verdict parsing is tolerant.** The gateway answers allow with `{"decision":"allow","verdict":"allow"}` (captured from the real gateway). A block is expected to use the same fields with `block`; a real block response has not been captured yet. `verdict.ts` also recognises `action`/`permissionDecision` equal to `block`/`deny`, plus `allowed:false`, `blocked:true` and `continue:false`, at the top level or one level down. Any other 2xx body is treated as **allow**.
- **Streaming exposure.** The assistant text streams before `PreModelResponse` can be checked. The TUI hides it while streaming (`ISLAND_HOLD_STREAM`), but in `-p` and `--mode json` the text is written to stdout as it arrives. The session and context still get the replaced message.
- Not sent: thinking blocks (they are removed when a response is blocked), image bytes (sent as `[image]`), and the user's own `!` shell commands.
- `PreModelResponse` is sent for every assistant message that has text, including text that comes before tool calls.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `HTTP 400 ... Unsupported agent_type` | The Island integration is registered for a different agent type. Set `ISLAND_AGENT_TYPE` to the type named in the error |
| `HTTP 401` or `403` | Wrong or revoked `ISLAND_API_KEY` |
| Footer shows `🛡 Island: not configured`, every prompt blocked | No API key or no email found. Check `/island-guard status`, then fix the env file and run `/island-guard reload` |
| Footer shows `🛡 Island: offline`, prompts blocked | The gateway is unreachable or timing out, and fail mode is `closed`. Check network access to the gateway host, or set `ISLAND_FAIL_MODE=open` if allowing without inspection is acceptable |
| `pi install` asks for a GitHub password | The machine has no read access over HTTPS. Use `gh auth setup-git`, or a fine-grained token in a git credential helper, or install from a local checkout with `--source` |

Add `ISLAND_DEBUG=true` to see the HTTP status and timing of every attempt on stderr (payloads are never logged).

## Development

```bash
npm install          # dev-only: pi types, typescript
npm test             # unit tests (node:test, no network)
npm run typecheck
```

End-to-end test with a local mock gateway and mock model, no real key or LLM needed:

```bash
node --experimental-strip-types test/e2e/mock-server.ts &
```

```bash
PI_OFFLINE=1 ISLAND_GATEWAY_URL=http://127.0.0.1:8787/hook ISLAND_API_KEY=test ISLAND_USER_EMAIL=dev@example.com \
  npx pi -ne -e ./test/e2e/mock-provider.ts -e ./src/index.ts --model mock/mock-model -p "RUN[echo hi]" </dev/null
```

The mock blocks payloads that contain `4111111111111111` or `BLOCK_ME`, and blocks tool calls that touch `/etc/shadow`. `RUN[cmd]` makes the mock model call `bash`, and `LEAK` makes it answer with a card number.

### Verification against the real gateway
1. Put a real key in `~/.pi/agent/island-guard.env` (never in this repo) and run `/island-guard test`. Expect `Island AI Guard OK: HTTP 200, verdict allow`.
2. Run a prompt, a tool call and a response with `ISLAND_DEBUG=true` and check that all four event types return HTTP 200.
3. Check that the events show up in the Island console under agent type **dev-pi** with the right session id, host and email.
4. With a blocking DLP policy enabled in Island, send a synthetic card number (`4111 1111 1111 1111`) and confirm it is blocked. Add the captured block body as a fixture in `test/verdict.test.ts`.
