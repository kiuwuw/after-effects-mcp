"""
Read-only Antigravity Python SDK caller for the After Effects AI Prompt bridge.
Runs LocalAgentConfig WITHOUT write/shell capabilities so it can only generate
ExtendScript text and cannot modify files or run commands on your PC.
"""

import asyncio
import json
import re
import sys
from google.antigravity import Agent, LocalAgentConfig

SYSTEM_INSTRUCTIONS = """You are an expert Adobe After Effects 2022 ExtendScript (ES3) assistant embedded inside an After Effects ScriptUI panel.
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
5. Use exact After Effects 2022 matchNames where helpful (e.g. "ADBE Transform Group", "ADBE Position", "ADBE Scale", "ADBE Opacity", "ADBE Rotate Z", "ADBE Gaussian Blur 2", "ADBE Drop Shadow", "ADBE Effect Parade", "ADBE Root Vectors Group")."""


def extract_json_object(text: str) -> dict:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


async def run_prompt(prompt: str, context: dict) -> dict:
    # No CapabilitiesConfig() -> read-only mode (no shell/write tools on your PC)
    config = LocalAgentConfig(system_instructions=SYSTEM_INSTRUCTIONS)
    user_message = (
        f"User Prompt: {prompt}\n\n"
        f"Current After Effects Context:\n{json.dumps(context or {}, indent=2)}"
    )

    chunks = []
    async with Agent(config) as agent:
        response = await agent.chat(user_message)
        async for token in response:
            chunks.append(token)

    full_text = "".join(chunks)
    parsed = extract_json_object(full_text)
    if not isinstance(parsed, dict) or not isinstance(parsed.get("extendscript"), str):
        raise ValueError("Antigravity SDK response did not include an 'extendscript' string.")

    return {
        "summary": parsed.get("summary") or "Executed AI ExtendScript.",
        "extendscript": parsed["extendscript"],
    }


def main() -> None:
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        prompt = payload.get("prompt", "")
        context = payload.get("context", {})
        if not prompt:
            raise ValueError("Missing 'prompt' in input.")
        result = asyncio.run(run_prompt(prompt, context))
        sys.stdout.write(json.dumps({"ok": True, **result}))
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": str(exc)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
