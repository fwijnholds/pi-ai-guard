#!/usr/bin/env bash
# Start, check or stop the two Docker test agents (pi-agent-1, pi-agent-2).
#
#   docker/agents.sh            start (build if needed) and health-check
#   docker/agents.sh restart    rebuild from this checkout and recreate
#   docker/agents.sh status     health-check running agents
#   docker/agents.sh stop       stop and remove the containers
#
# Needs island-guard.env in the repo root (Island key). agents.env (ANTHROPIC_API_KEY) is optional.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
COMPOSE=(docker compose -f "$ROOT/docker/compose.yaml")
AGENTS=(pi-agent-1 pi-agent-2)

red() { printf '\033[31m%s\033[0m\n' "$*"; }
green() { printf '\033[32m%s\033[0m\n' "$*"; }

preflight() {
  docker info >/dev/null 2>&1 || { red "Docker is not running. Start Docker Desktop first."; exit 1; }
  [[ -f "$ROOT/island-guard.env" ]] || {
    red "Missing $ROOT/island-guard.env (copy island-guard.env.example and add ISLAND_API_KEY)."; exit 1; }
  [[ -f "$ROOT/agents.env" ]] || echo "No agents.env: agents use the offline mock model (add ANTHROPIC_API_KEY=... to use Claude)."
}

status() {
  local ok=0
  for a in "${AGENTS[@]}"; do
    if [[ "$(docker inspect -f '{{.State.Running}}' "$a" 2>/dev/null)" != "true" ]]; then
      red "$a: not running"; ok=1; continue
    fi
    local model guard
    model="$(docker logs "$a" 2>&1 | grep 'startup model' | tail -1 | sed 's/startup model: //')"
    guard="$(docker exec "$a" bash -c 'timeout 60 pi -p "/island-guard test" </dev/null 2>&1' | tail -1)"
    if [[ "$guard" == *"Island AI Guard OK"* ]]; then green "$a: up | model $model | $guard"
    else red "$a: up | model $model | $guard"; ok=1; fi
  done
  return $ok
}

wait_ready() {
  for a in "${AGENTS[@]}"; do
    for _ in $(seq 1 30); do
      docker exec "$a" grep -q "listening on" /tmp/agent-link.log 2>/dev/null && break
      sleep 1
    done
  done
}

case "${1:-start}" in
  start)
    preflight
    "${COMPOSE[@]}" up -d --build
    wait_ready
    status
    echo
    echo "Open an agent:   docker exec -it pi-agent-1 pi"
    echo "Let them chat:   $ROOT/docker/chat.sh \"Plan a team lunch\" 6"
    ;;
  restart)
    preflight
    "${COMPOSE[@]}" up -d --build --force-recreate
    wait_ready
    status
    ;;
  status) status ;;
  stop) "${COMPOSE[@]}" down ;;
  *) echo "usage: $0 [start|restart|status|stop]"; exit 2 ;;
esac
