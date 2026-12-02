#!/usr/bin/env bash
set -e
# Local mock model on 127.0.0.1:8787 (only the /v1/chat/completions route is used;
# guard events go to the real Island gateway configured in island-guard.env).
node --experimental-strip-types /opt/mock/mock-server.ts >/tmp/mock-model.log 2>&1 &
# Pick the startup model: real Anthropic model when a key is provided, else the mock.
# Listener for send_to_agent messages from the other agent (log: /tmp/agent-link.log).
node --experimental-strip-types /opt/agent-link/server.ts >>/tmp/agent-link.log 2>&1 &

if [ -n "${ANTHROPIC_API_KEY:-}" ]; then PROVIDER=anthropic MODEL="${PI_MODEL:-claude-sonnet-5-5}"
else PROVIDER=mock MODEL=mock-model; fi
PROVIDER="$PROVIDER" MODEL="$MODEL" node -e 'const f="/root/.pi/agent/settings.json",fs=require("fs"),s=JSON.parse(fs.readFileSync(f));s.defaultProvider=process.env.PROVIDER;s.defaultModel=process.env.MODEL;fs.writeFileSync(f,JSON.stringify(s,null,2))'
echo "startup model: $PROVIDER/$MODEL"
if [ "$#" -gt 0 ]; then exec "$@"; fi
echo "pi agent $(hostname) ready. Use: docker exec -it $(hostname) pi"
exec sleep infinity
