# Changelog

## [1.0.0] - 2026-12-02

- First release. Prompts (`UserPromptSubmit`), tool calls (`PreToolUse`), tool results (`PostToolUse`) and assistant responses (`PreModelResponse`) are sent to the Island AI Guard Gateway.
- Enforce, monitor and off modes; fail-closed by default.
- Configured through an env file (`~/.pi/agent/island-guard.env`) or environment variables.
- `/island-guard status|test|reload`, a footer status, and a TUI placeholder that hides streamed text until the verdict arrives.
- `scripts/install.sh` for fleet rollout.
