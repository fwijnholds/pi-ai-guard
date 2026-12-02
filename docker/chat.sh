#!/usr/bin/env bash
# Let pi-agent-1 and pi-agent-2 talk to each other. Runs on the host.
# Each reply is fed to the other agent as its next prompt, so every message passes
# through Island AI Guard twice (PreModelResponse on the sender, UserPromptSubmit on the receiver).
#
#   docker/chat.sh "Debate: tabs vs spaces" 6
#
# Each agent keeps its own Pi session (--session-id), so both remember the conversation.
set -euo pipefail

TOPIC="${1:-Introduce yourself and ask the other agent one question.}"
TURNS="${2:-6}"
A=pi-agent-1
B=pi-agent-2
SESSION="chat-$(date +%Y%m%d-%H%M%S)"
RULES="You are chatting with another AI agent called %s in a relay. Reply in at most 3 sentences, plain text, no tool use. Stay on topic."

ask() { # container, other, message
  docker exec "$1" pi -p --session-id "$SESSION" \
    --append-system-prompt "$(printf "$RULES" "$2")" "$3" </dev/null 2>&1 |
    grep -v "^Warning: No project session found" || true
}

echo "session $SESSION | topic: $TOPIC | $TURNS turns"
msg="$TOPIC"
from=$A; to=$B
for ((i = 1; i <= TURNS; i++)); do
  reply="$(ask "$from" "$to" "$msg")" || { echo "[$from] error: $reply"; exit 1; }
  printf '\n\033[1m%s:\033[0m %s\n' "$from" "$reply"
  case "$reply" in *"Blocked by Island AI Guard"*|*"Response withheld"*)
    echo "-- conversation stopped by Island AI Guard"; exit 0 ;; esac
  msg="$reply"
  tmp=$from; from=$to; to=$tmp
done
