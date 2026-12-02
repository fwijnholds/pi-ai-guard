# Test image: Pi coding agent + Island AI Guard extension (from this checkout) + offline mock model.
# The API key is NOT baked in: island-guard.env is mounted read-only at runtime.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@1.7.0

# Extension under test (local path install, same code as tag v1.0.0)
COPY package.json CHANGELOG.md /opt/pi-ai-guard/
COPY src /opt/pi-ai-guard/src
# Offline model so the agents work without a provider key (fake OpenAI-compatible endpoint)
COPY test/e2e/mock-server.ts test/e2e/mock-provider.ts /opt/mock/
# send_to_agent tool + listener so the test agents can message each other
COPY docker/agent-link /opt/agent-link

RUN pi install /opt/pi-ai-guard \
 && pi install /opt/mock/mock-provider.ts \
 && pi install /opt/agent-link/extension.ts \
 && pi install npm:@dietrichgebert/ponytail@5.3.3 \
 && node -e 'const f="/root/.pi/agent/settings.json",fs=require("fs"),s=JSON.parse(fs.readFileSync(f));s.defaultProvider="mock";s.defaultModel="mock-model";fs.writeFileSync(f,JSON.stringify(s,null,2))' \
 && cat /root/.pi/agent/settings.json

WORKDIR /workspace
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
