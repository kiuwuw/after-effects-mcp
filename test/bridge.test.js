import test from "node:test";
import assert from "node:assert/strict";
import { createBridgeServer } from "../src/bridge-server.js";

test("bridge server /health and /prompt endpoints work with Antigravity SDK and Gemini callers", async () => {
  const server = createBridgeServer({
    sdkCaller: async ({ prompt, context }) => ({
      summary: `Mocked SDK for: ${prompt}`,
      extendscript: `// comp: ${context?.activeComp?.name || "none"}\nvar x = 1;`
    }),
    geminiCaller: async ({ prompt, context, model }) => ({
      summary: `Mocked ${model} for: ${prompt}`,
      extendscript: `// comp: ${context?.activeComp?.name || "none"}\nvar x = 2;`
    })
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.service, "after-effects-antigravity-bridge");

    // Default without API key -> antigravity-sdk
    const sdkRes = await fetch(`${baseUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Add a red solid",
        context: { activeComp: { name: "Main Comp" } }
      })
    });
    assert.equal(sdkRes.status, 200);
    const sdkJson = await sdkRes.json();
    assert.equal(sdkJson.ok, true);
    assert.equal(sdkJson.backend, "antigravity-sdk");
    assert.match(sdkJson.summary, /Mocked SDK/);
    assert.match(sdkJson.extendscript, /Main Comp/);

    // With explicit API key -> gemini-api
    const geminiRes = await fetch(`${baseUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Add a blue solid",
        apiKey: "test-key",
        model: "gemini-2.5-flash"
      })
    });
    assert.equal(geminiRes.status, 200);
    const geminiJson = await geminiRes.json();
    assert.equal(geminiJson.ok, true);
    assert.equal(geminiJson.backend, "gemini-api");
    assert.match(geminiJson.summary, /Mocked gemini-2\.5-flash/);

    const badRes = await fetch(`${baseUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    assert.equal(badRes.status, 400);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
