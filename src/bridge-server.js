import http from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SDK_CALLER_PATH = path.join(__dirname, "antigravity_sdk_caller.py");
const PYTHON_BIN = process.env.PYTHON_PATH || "python";

const DEFAULT_PORT = Number(process.env.AE_BRIDGE_PORT || 3456);
const DEFAULT_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const SYSTEM_INSTRUCTION = `You are an expert Adobe After Effects 2022 ExtendScript (ES3) assistant embedded inside an After Effects ScriptUI panel.
The user will give you a natural language prompt and JSON context describing their current After Effects project, active composition, and layers.

Respond with ONLY a valid JSON object (no markdown fences, no extra text) matching this exact schema:
{
  "summary": "Short 1-2 sentence description of what you are doing in After Effects",
  "extendscript": "Valid ES3 ExtendScript code to execute inside After Effects 2022"
}

Rules for "extendscript":
1. After Effects 2022 uses ECMAScript 3 (ES3):
   - Use 'var', NOT 'let' or 'const'.
   - Do NOT use arrow functions, template literals, destructuring, spread syntax, or Array.prototype.map/forEach.
   - Use standard 'for (var i = 0; i < arr.length; i++)' loops.
2. Do NOT call app.beginUndoGroup() or app.endUndoGroup() — the panel wraps your code in an undo group automatically.
3. Do NOT show alert() dialogs unless an error must be reported; prefer working silently on the active comp (app.project.activeItem).
4. If no active composition exists and the user asks to add layers, create a 1920x1080 24fps 10s comp first or throw an Error("Please open or select a composition first.").
5. Use exact After Effects 2022 matchNames where helpful (e.g. "ADBE Transform Group", "ADBE Position", "ADBE Scale", "ADBE Opacity", "ADBE Rotate Z", "ADBE Gaussian Blur 2", "ADBE Drop Shadow", "ADBE Effect Parade", "ADBE Root Vectors Group").`;

export async function callGemini({ prompt, context, apiKey, model = DEFAULT_MODEL }) {
  const key = apiKey || process.env.GEMINI_API_KEY;
  if (!key) {
    throw new Error(
      "Missing Gemini API key. Enter it in the panel or set the GEMINI_API_KEY environment variable."
    );
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(key)}`;

  const userMessage = [
    `User Prompt: ${prompt}`,
    "",
    "Current After Effects Context:",
    JSON.stringify(context || {}, null, 2)
  ].join("\n");

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: SYSTEM_INSTRUCTION }]
      },
      contents: [
        {
          role: "user",
          parts: [{ text: userMessage }]
        }
      ],
      generationConfig: {
        responseMimeType: "application/json",
        temperature: 0.2
      }
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("Gemini API returned an empty response.");
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Strip accidental markdown fences if present
    const cleaned = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
    parsed = JSON.parse(cleaned);
  }

  if (!parsed || typeof parsed.extendscript !== "string") {
    throw new Error("Gemini response did not include an 'extendscript' string.");
  }

  return {
    summary: parsed.summary || "Executed AI ExtendScript.",
    extendscript: parsed.extendscript
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2 * 1024 * 1024) {
        reject(new Error("Request body too large."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error(`Invalid JSON body: ${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
    "Connection": "close"
  });
  res.end(body);
}

export function callAntigravitySdk({ prompt, context, pythonBin = PYTHON_BIN, scriptPath = SDK_CALLER_PATH }) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonBin, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      reject(new Error(`Failed to launch Python Antigravity SDK: ${err.message}`));
    });

    child.on("close", (code) => {
      try {
        const parsed = JSON.parse(stdout.trim() || "{}");
        if (!parsed.ok) {
          return reject(
            new Error(parsed.error || stderr.trim() || `Antigravity SDK exited with code ${code}`)
          );
        }
        return resolve({
          summary: parsed.summary,
          extendscript: parsed.extendscript
        });
      } catch {
        return reject(
          new Error(
            `Invalid response from Antigravity SDK (exit ${code}): ${stderr.trim() || stdout.trim()}`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify({ prompt, context }));
    child.stdin.end();
  });
}

export function createBridgeServer({
  geminiCaller = callGemini,
  sdkCaller = callAntigravitySdk
} = {}) {
  return http.createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "after-effects-antigravity-bridge",
          defaultBackend: process.env.GEMINI_API_KEY ? "gemini-api" : "antigravity-sdk",
          hasEnvApiKey: Boolean(process.env.GEMINI_API_KEY),
          defaultModel: DEFAULT_MODEL
        });
      }

      if (req.method === "POST" && req.url === "/prompt") {
        const body = await readJsonBody(req);
        if (!body.prompt || typeof body.prompt !== "string") {
          return sendJson(res, 400, { ok: false, error: "Missing 'prompt' string." });
        }

        const useGeminiApi =
          body.backend === "gemini-api" ||
          Boolean(body.apiKey) ||
          (body.backend !== "antigravity-sdk" && Boolean(process.env.GEMINI_API_KEY));

        const result = useGeminiApi
          ? await geminiCaller({
              prompt: body.prompt,
              context: body.context,
              apiKey: body.apiKey,
              model: body.model || DEFAULT_MODEL
            })
          : await sdkCaller({
              prompt: body.prompt,
              context: body.context
            });

        return sendJson(res, 200, {
          ok: true,
          backend: useGeminiApi ? "gemini-api" : "antigravity-sdk",
          summary: result.summary,
          extendscript: result.extendscript
        });
      }

      return sendJson(res, 404, { ok: false, error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, {
        ok: false,
        error: err && err.message ? err.message : String(err)
      });
    }
  });
}

// Start server if executed directly
const isMain =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop());

if (isMain) {
  const server = createBridgeServer();
  server.listen(DEFAULT_PORT, "127.0.0.1", () => {
    console.log(`After Effects Gemini Bridge listening on http://127.0.0.1:${DEFAULT_PORT}`);
  });
}
