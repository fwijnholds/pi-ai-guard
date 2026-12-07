# Changelog

## [1.0.1] - 2026-12-02

- Send `agent_type: "dev-pi"`, the type the Island integration is registered for (the gateway rejected `pi-dev` with HTTP 400). Override with `ISLAND_AGENT_TYPE`.
- Installer tracks `main` by default instead of a pinned tag; `--ref` still pins.
- Docs: requirements, update and remove, troubleshooting, the verdict shape captured from the real gateway, and a Pi integration guide (`docs/pi-integration.md`).

## [1.0.0] - 2026-12-02

- First release. Prompts (`UserPromptSubmit`), tool calls (`PreToolUse`), tool results (`PostToolUse`) and assistant responses (`PreModelResponse`) are sent to the Island AI Guard Gateway.
- Enforce, monitor and off modes; fail-closed by default.
- Configured through an env file (`~/.pi/agent/island-guard.env`) or environment variables.
- `/island-guard status|test|reload`, a footer status, and a TUI placeholder that hides streamed text until the verdict arrives.
- `scripts/install.sh` for fleet rollout.
