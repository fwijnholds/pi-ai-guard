#!/usr/bin/env bash
# Install / upgrade the Island AI Guard extension for Pi on this machine.
#
#   ISLAND_API_KEY=... ./install.sh [--email user@corp.com] [--ref <branch|tag>] [--force] [--skip-test]
#   ./install.sh --key-file /path/to/key.txt ...
#
# Idempotent: re-run (or `pi update --extensions`) to pick up the latest main; --ref pins a branch, tag or commit. An existing API key in the env file is kept
# unless --force is given. The key is never echoed.
set -euo pipefail

REPO="git:gitlab.com/island3392137/pi-ai-guard"
REF=""   # empty = track the default branch (main); `pi update --extensions` pulls the latest
EMAIL="${ISLAND_USER_EMAIL:-}"
KEY="${ISLAND_API_KEY:-}"
FORCE=0
SKIP_TEST=0
AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
ENV_FILE="$AGENT_DIR/island-guard.env"

die() { echo "error: $*" >&2; exit 1; }
info() { echo "==> $*"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --email) EMAIL="$2"; shift 2 ;;
    --ref) REF="$2"; shift 2 ;;
    --key-file) [[ -r "$2" ]] || die "cannot read $2"; KEY="$(tr -d '\r\n' < "$2")"; shift 2 ;;
    --source) REPO="$2"; shift 2 ;;   # e.g. a local checkout path for testing
    --force) FORCE=1; shift ;;
    --skip-test) SKIP_TEST=1; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) die "unknown argument: $1" ;;
  esac
done

command -v pi >/dev/null 2>&1 || die "pi is not on PATH (npm install -g @earendil-works/pi-coding-agent)"
command -v git >/dev/null 2>&1 || die "git is required"

# 1. Install the package. No ref tracks main; pass --ref to pin a branch, tag or commit.
SOURCE="$REPO"
[[ "$REPO" == git:* && -n "$REF" ]] && SOURCE="$REPO@$REF"
info "Installing $SOURCE"
pi install "$SOURCE"

# 2. Write the env file (mode 600).
mkdir -p "$AGENT_DIR"
existing_key=""
if [[ -f "$ENV_FILE" ]]; then
  existing_key="$(grep -E '^ISLAND_API_KEY=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
fi

if [[ -n "$existing_key" && "$existing_key" != "replace-me" && $FORCE -eq 0 ]]; then
  info "Keeping existing API key in $ENV_FILE (use --force to replace)"
  KEY=""
elif [[ -z "$KEY" ]]; then
  if [[ -t 0 ]]; then
    read -r -s -p "Island AI Guard API key: " KEY; echo
  fi
  [[ -n "$KEY" ]] || die "no API key: set ISLAND_API_KEY, pass --key-file, or run interactively"
fi

if [[ -z "$EMAIL" ]]; then
  EMAIL="$(git config --global user.email 2>/dev/null || true)"
fi
[[ -n "$EMAIL" ]] || echo "warning: no user email; set --email or git config --global user.email (required in fail-closed mode)" >&2

tmp="$(mktemp "$AGENT_DIR/.island-guard.env.XXXXXX")"
chmod 600 "$tmp"
{
  echo "# Island AI Guard for Pi. Managed by install.sh. Do not commit."
  if [[ -n "$KEY" ]]; then echo "ISLAND_API_KEY=$KEY"; else echo "ISLAND_API_KEY=$existing_key"; fi
  [[ -n "$EMAIL" ]] && echo "ISLAND_USER_EMAIL=$EMAIL"
  # Preserve any other settings already in the file.
  if [[ -f "$ENV_FILE" ]]; then
    grep -vE '^(ISLAND_API_KEY|ISLAND_USER_EMAIL)=|^# Island AI Guard for Pi' "$ENV_FILE" || true
  fi
} > "$tmp"
mv "$tmp" "$ENV_FILE"
chmod 600 "$ENV_FILE"
info "Wrote $ENV_FILE (mode 600)"

# 3. Connectivity test against the gateway.
if [[ $SKIP_TEST -eq 0 ]]; then
  info "Testing connectivity to Island AI Guard"
  out="$(PI_OFFLINE=1 pi -p "/island-guard test" </dev/null 2>&1 || true)"
  echo "$out" | grep -E "Island AI Guard (OK|FAILED)|Not configured" || echo "$out" | tail -5
  echo "$out" | grep -q "Island AI Guard OK" || die "connectivity test failed"
fi
info "Done. Start pi and run /island-guard status to confirm."
