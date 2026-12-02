import { spawn, execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { buildExtendScript } from "./jsx-helpers.js";

const execFileAsync = promisify(execFile);

export const DEFAULT_AE_PATH =
  process.env.AE_PATH ||
  "C:\\Program Files\\Adobe\\Adobe After Effects 2022\\Support Files\\AfterFX.exe";

export const DEFAULT_AERENDER_PATH =
  process.env.AERENDER_PATH ||
  "C:\\Program Files\\Adobe\\Adobe After Effects 2022\\Support Files\\aerender.exe";

const TEMP_ROOT = path.join(os.tmpdir(), "ae-mcp");

async function ensureTempDir() {
  await fs.mkdir(TEMP_ROOT, { recursive: true });
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks whether AfterFX.exe is currently running on Windows.
 */
export async function isAfterEffectsRunning() {
  try {
    const { stdout } = await execFileAsync("tasklist", ["/FI", "IMAGENAME eq AfterFX.exe", "/NH"], {
      windowsHide: true
    });
    return stdout.toLowerCase().includes("afterfx.exe");
  } catch {
    return false;
  }
}

/**
 * Runs an ExtendScript body inside Adobe After Effects 2022 and returns the parsed JSON result.
 */
export async function runExtendScript(
  body,
  {
    undoGroupName = null,
    timeoutMs = 30000,
    includeHelpers = true,
    aePath = DEFAULT_AE_PATH,
    launchIfClosed = true
  } = {}
) {
  if (!(await fileExists(aePath))) {
    throw new Error(
      `After Effects executable not found at "${aePath}". Set AE_PATH environment variable to your AfterFX.exe path.`
    );
  }

  const running = await isAfterEffectsRunning();
  if (!running && !launchIfClosed) {
    throw new Error("Adobe After Effects 2022 is not running.");
  }

  await ensureTempDir();
  const id = crypto.randomUUID();
  const scriptPath = path.join(TEMP_ROOT, `${id}.jsx`);
  const resultPath = path.join(TEMP_ROOT, `${id}.json`);

  const wrappedScript = buildExtendScript({
    body,
    resultPath,
    undoGroupName,
    includeHelpers
  });

  await fs.writeFile(scriptPath, wrappedScript, "utf8");

  try {
    const child = spawn(aePath, ["-r", scriptPath], {
      detached: true,
      stdio: "ignore",
      windowsHide: true
    });
    child.unref();

    // If AE wasn't running yet, give it extra time to cold-start.
    const effectiveTimeout = running ? timeoutMs : Math.max(timeoutMs, 90000);
    const deadline = Date.now() + effectiveTimeout;

    while (Date.now() < deadline) {
      if (await fileExists(resultPath)) {
        const raw = await fs.readFile(resultPath, "utf8");
        let parsed;
        try {
          parsed = JSON.parse(raw);
        } catch (parseErr) {
          throw new Error(`Invalid JSON returned from After Effects: ${parseErr.message}\nRaw: ${raw}`);
        }
        if (!parsed.ok) {
          const errMsg = parsed.error?.message || "Unknown ExtendScript error";
          const lineInfo = parsed.error?.line ? ` (line ${parsed.error.line})` : "";
          throw new Error(`After Effects ExtendScript error${lineInfo}: ${errMsg}`);
        }
        return parsed.data;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    throw new Error(
      `Timed out after ${effectiveTimeout}ms waiting for After Effects response. ` +
        `Make sure After Effects 2022 is responsive (no modal dialogs open) and ` +
        `"Allow Scripts to Write Files and Access Network" is enabled under ` +
        `Edit > Preferences > Scripting & Expressions.`
    );
  } finally {
    await Promise.allSettled([
      fs.unlink(scriptPath),
      fs.unlink(resultPath),
      fs.unlink(`${resultPath}.tmp`)
    ]);
  }
}

/**
 * Runs aerender.exe for headless composition rendering.
 */
export async function runAeRender({
  projectPath,
  compName,
  outputPath,
  renderSettings,
  outputModule,
  startFrame,
  endFrame,
  aerenderPath = DEFAULT_AERENDER_PATH,
  timeoutMs = 600000
}) {
  if (!(await fileExists(aerenderPath))) {
    throw new Error(
      `aerender executable not found at "${aerenderPath}". Set AERENDER_PATH environment variable to your aerender.exe path.`
    );
  }

  const args = ["-project", projectPath, "-comp", compName, "-output", outputPath];
  if (renderSettings) args.push("-RStemplate", renderSettings);
  if (outputModule) args.push("-OMtemplate", outputModule);
  if (typeof startFrame === "number") args.push("-s", String(startFrame));
  if (typeof endFrame === "number") args.push("-e", String(endFrame));

  const { stdout, stderr } = await execFileAsync(aerenderPath, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 10 * 1024 * 1024
  });

  return {
    outputPath,
    stdout: stdout.trim(),
    stderr: stderr.trim()
  };
}
