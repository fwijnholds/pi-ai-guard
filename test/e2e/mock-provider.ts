// Test-only Pi extension: registers the mock OpenAI-compatible model served by mock-server.ts.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  const port = process.env.MOCK_PORT ?? "8787";
  pi.registerProvider("mock", {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    apiKey: "mock-not-a-secret",
    api: "openai-completions",
    models: [{
      id: "mock-model", name: "Mock", reasoning: false, input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 32000, maxTokens: 1024,
    }],
  });
}
