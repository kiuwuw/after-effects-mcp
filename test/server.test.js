import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { ES3_JSON_POLYFILL, buildExtendScript, escapeJsxString } from "../src/jsx-helpers.js";
import { parseSilenceDetectToSpeechSegments, parseSrt } from "../src/tools/autocut-tools.js";
import { analyzePcm16MonoBuffer } from "../src/tools/advanced-tools.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

test("escapeJsxString escapes backslashes, quotes, and newlines", () => {
  const input = 'C:\\temp\\"hello"\nworld\t!';
  const escaped = escapeJsxString(input);
  assert.equal(escaped, 'C:\\\\temp\\\\\\"hello\\"\\nworld\\t!');
});

test("ES3_JSON_POLYFILL serializes objects, arrays, and primitives when JSON is undefined", () => {
  const sandbox = { JSON: undefined };
  vm.runInNewContext(ES3_JSON_POLYFILL, sandbox);
  const result = sandbox.JSON.stringify({
    ok: true,
    count: 3,
    items: ["a", null, false, { nested: 42 }]
  });
  assert.equal(result, '{"ok":true,"count":3,"items":["a",null,false,{"nested":42}]}');
});

test("buildExtendScript wraps body with undo group and helpers", () => {
  const jsx = buildExtendScript({
    body: "return 123;",
    resultPath: "C:\\temp\\out.json",
    undoGroupName: 'Test "Undo"'
  });
  assert.match(jsx, /app\.beginUndoGroup\("Test \\"Undo\\""\)/);
  assert.match(jsx, /app\.endUndoGroup\(\)/);
  assert.match(jsx, /C:\/temp\/out\.json/);
  assert.match(jsx, /__aeFindComp/);
});

test("MCP server starts over stdio and lists all After Effects tools", async () => {
  const serverPath = path.join(ROOT_DIR, "src", "index.js");
  const child = spawn(process.execPath, [serverPath], {
    stdio: ["pipe", "pipe", "pipe"]
  });

  let stdoutBuffer = "";
  const responses = [];

  child.stdout.on("data", (chunk) => {
    stdoutBuffer += chunk.toString("utf8");
    const lines = stdoutBuffer.split(/\r?\n/);
    stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) {
      if (line.trim()) {
        responses.push(JSON.parse(line));
      }
    }
  });

  const send = (msg) => {
    child.stdin.write(JSON.stringify(msg) + "\n");
  };

  send({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "test-client", version: "1.0.0" }
    }
  });

  await new Promise((resolve) => setTimeout(resolve, 300));

  send({
    jsonrpc: "2.0",
    method: "notifications/initialized"
  });

  send({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/list",
    params: {}
  });

  const deadline = Date.now() + 5000;
  while (responses.length < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  child.kill();

  const initResp = responses.find((r) => r.id === 1);
  assert.ok(initResp, "Expected initialize response");
  assert.equal(initResp.result.serverInfo.name, "after-effects-2022");

  const toolsResp = responses.find((r) => r.id === 2);
  assert.ok(toolsResp, "Expected tools/list response");
  const toolNames = toolsResp.result.tools.map((t) => t.name);
  assert.ok(toolNames.includes("ae_get_status"));
  assert.ok(toolNames.includes("ae_create_composition"));
  assert.ok(toolNames.includes("ae_add_layer"));
  assert.ok(toolNames.includes("ae_set_keyframe"));
  assert.ok(toolNames.includes("ae_set_expression"));
  assert.ok(toolNames.includes("ae_add_effect"));
  assert.ok(toolNames.includes("ae_render_comp"));
  assert.ok(toolNames.includes("ae_run_extendscript"));
  assert.ok(toolNames.includes("ae_auto_cut_silence"));
  assert.ok(toolNames.includes("ae_import_srt_captions"));
  assert.ok(toolNames.includes("ae_create_mask"));
  assert.ok(toolNames.includes("ae_precompose_layers"));
  assert.ok(toolNames.includes("ae_add_markers"));
  assert.ok(toolNames.includes("ae_analyze_audio_beats"));
  assert.ok(toolNames.includes("ae_preview_frame"));
  assert.ok(toolNames.includes("ae_build_camera_and_null_rig"));
  assert.ok(toolNames.includes("ae_build_vox_component"));
  assert.ok(toolNames.includes("ae_build_saas_component"));
  assert.ok(toolNames.includes("ae_apply_sound_design"));
  assert.ok(toolNames.includes("ae_set_matte_and_blend"));
  assert.ok(toolNames.includes("ae_audit_composition_qa"));
  assert.equal(toolNames.length, 31);
});

test("analyzePcm16MonoBuffer detects synthetic 120 BPM pulse train", () => {
  const sampleRate = 22050;
  const durationSec = 4;
  const totalSamples = sampleRate * durationSec;
  const buf = Buffer.alloc(44 + totalSamples * 2);
  buf.write("RIFF", 0, "ascii");
  // Place a short 30ms burst every 0.5s (120 BPM)
  for (let beat = 0; beat < 8; beat++) {
    const startSample = Math.round(beat * 0.5 * sampleRate);
    const burstLen = Math.round(0.03 * sampleRate);
    for (let i = 0; i < burstLen && startSample + i < totalSamples; i++) {
      const val = Math.round(Math.sin(i * 0.3) * 28000);
      buf.writeInt16LE(val, 44 + (startSample + i) * 2);
    }
  }
  const res = analyzePcm16MonoBuffer(buf, sampleRate, 0.02, 0.28);
  assert.equal(res.estimatedBpm, 120);
  assert.ok(res.beatTimestamps.length >= 6);
});

test("parseSilenceDetectToSpeechSegments inverts silences and applies padding", () => {
  const stderr = [
    "[silencedetect @ 0x1] silence_start: 1.5",
    "[silencedetect @ 0x1] silence_end: 3.0",
    "[silencedetect @ 0x1] silence_start: 5.0",
    "[silencedetect @ 0x1] silence_end: 6.0"
  ].join("\n");

  const segs = parseSilenceDetectToSpeechSegments(stderr, 8.0, { paddingSec: 0.1 });
  assert.deepEqual(segs, [
    { start: 0, end: 1.6 },
    { start: 2.9, end: 5.1 },
    { start: 5.9, end: 8.0 }
  ]);
});

test("parseSrt parses standard SubRip subtitle blocks", () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
Halo semuanya

2
00:00:04,200 --> 00:00:06,000
Selamat datang di 6lders`;

  const caps = parseSrt(srt);
  assert.equal(caps.length, 2);
  assert.deepEqual(caps[0], { index: 1, start: 1, end: 3.5, text: "Halo semuanya" });
  assert.deepEqual(caps[1], { index: 2, start: 4.2, end: 6, text: "Selamat datang di 6lders" });
});
