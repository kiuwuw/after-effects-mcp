import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { runExtendScript } from "../ae-runner.js";
import { escapeJsxString } from "../jsx-helpers.js";

const execFileAsync = promisify(execFile);

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
  };
}

const layerIdentifierSchema = z
  .union([z.number().int().min(1), z.string().min(1)])
  .describe("1-based layer index or exact layer name.");

/**
 * Computes BPM, beat onset timestamps, and RMS envelope from a 16-bit mono PCM WAV buffer.
 */
export function analyzePcm16MonoBuffer(buffer, sampleRate = 22050, hopSec = 0.02, minIntervalSec = 0.28) {
  // Skip 44-byte WAV header if present
  const dataOffset =
    buffer.length > 44 && buffer.toString("ascii", 0, 4) === "RIFF" ? 44 : 0;
  const totalSamples = Math.floor((buffer.length - dataOffset) / 2);
  if (totalSamples <= 0) {
    return { durationSec: 0, estimatedBpm: 120, beatTimestamps: [], peakRms: 0 };
  }

  const hopSamples = Math.max(1, Math.round(sampleRate * hopSec));
  const numFrames = Math.floor(totalSamples / hopSamples);
  const rms = new Float64Array(numFrames);
  let maxRms = 0;

  for (let f = 0; f < numFrames; f++) {
    let sumSq = 0;
    const baseByte = dataOffset + f * hopSamples * 2;
    for (let i = 0; i < hopSamples; i++) {
      const sample = buffer.readInt16LE(baseByte + i * 2) / 32768.0;
      sumSq += sample * sample;
    }
    const val = Math.sqrt(sumSq / hopSamples);
    rms[f] = val;
    if (val > maxRms) maxRms = val;
  }

  // Compute positive first-order onset flux
  const onset = new Float64Array(numFrames);
  for (let f = 1; f < numFrames; f++) {
    const diff = rms[f] - rms[f - 1];
    onset[f] = diff > 0 ? diff : 0;
  }

  // Adaptive local threshold (window of +-0.4s)
  const winRadius = Math.max(2, Math.round(0.4 / hopSec));
  const minHopGap = Math.max(1, Math.round(minIntervalSec / hopSec));
  const beatTimestamps = [];
  let lastPeakFrame = -minHopGap;

  for (let f = 1; f < numFrames - 1; f++) {
    if (onset[f] <= onset[f - 1] || onset[f] < onset[f + 1]) continue;
    if (f - lastPeakFrame < minHopGap) continue;

    let sumLocal = 0;
    let countLocal = 0;
    const startW = Math.max(0, f - winRadius);
    const endW = Math.min(numFrames - 1, f + winRadius);
    for (let w = startW; w <= endW; w++) {
      sumLocal += onset[w];
      countLocal++;
    }
    const meanLocal = sumLocal / Math.max(1, countLocal);
    const threshold = Math.max(maxRms * 0.08, meanLocal * 1.65);

    if (onset[f] >= threshold) {
      beatTimestamps.push(Number((f * hopSec).toFixed(3)));
      lastPeakFrame = f;
    }
  }

  // Estimate BPM from inter-onset intervals folded into [75, 165] BPM range
  const candidateBpms = [];
  for (let i = 1; i < beatTimestamps.length; i++) {
    const ioi = beatTimestamps[i] - beatTimestamps[i - 1];
    if (ioi <= 0.18 || ioi >= 2.0) continue;
    let bpm = 60.0 / ioi;
    while (bpm < 75) bpm *= 2;
    while (bpm > 165) bpm /= 2;
    candidateBpms.push(bpm);
  }

  let estimatedBpm = 120;
  if (candidateBpms.length > 0) {
    // Histogram binning with 2-BPM resolution
    const bins = new Map();
    for (const b of candidateBpms) {
      const bin = Math.round(b / 2) * 2;
      bins.set(bin, (bins.get(bin) || 0) + 1);
    }
    let bestBin = 120;
    let bestCount = -1;
    for (const [bin, count] of bins.entries()) {
      if (count > bestCount) {
        bestCount = count;
        bestBin = bin;
      }
    }
    // Average all candidates near bestBin
    const near = candidateBpms.filter((b) => Math.abs(b - bestBin) <= 4);
    const sumNear = near.reduce((a, b) => a + b, 0);
    estimatedBpm = Math.round(sumNear / near.length);
  }

  return {
    durationSec: Number((totalSamples / sampleRate).toFixed(3)),
    estimatedBpm,
    beatTimestamps,
    peakRms: Number(maxRms.toFixed(4))
  };
}

async function analyzeAudioFileWithFfmpeg(audioPath, minIntervalSec = 0.28) {
  await fs.access(audioPath);
  const ffmpegBin = process.env.FFMPEG_PATH || "ffmpeg";
  const tmpWav = path.join(os.tmpdir(), `ae-mcp-audio-${Date.now()}.wav`);
  try {
    await execFileAsync(
      ffmpegBin,
      [
        "-y",
        "-i",
        audioPath,
        "-ac",
        "1",
        "-ar",
        "22050",
        "-f",
        "wav",
        tmpWav
      ],
      { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
    );
    const buf = await fs.readFile(tmpWav);
    return analyzePcm16MonoBuffer(buf, 22050, 0.02, minIntervalSec);
  } finally {
    await fs.unlink(tmpWav).catch(() => {});
  }
}

export function registerAdvancedTools(server) {
  server.tool(
    "ae_create_mask",
    "Add a rectangular, elliptical, or custom polygon/Bezier mask to a layer in After Effects 2022.",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      name: z.string().optional().default("Mask 1").describe("Name for the mask."),
      shapeType: z
        .enum(["rectangle", "ellipse", "polygon"])
        .optional()
        .default("rectangle")
        .describe("Mask geometry type."),
      rect: z
        .array(z.number())
        .length(4)
        .optional()
        .describe("For rectangle/ellipse: [x, y, width, height] in layer coordinates."),
      vertices: z
        .array(z.array(z.number()).length(2))
        .min(3)
        .optional()
        .describe("For polygon: array of [x, y] vertices."),
      mode: z
        .enum(["add", "subtract", "intersect", "difference", "none"])
        .optional()
        .default("add")
        .describe("Mask blending mode."),
      feather: z.number().min(0).optional().default(0).describe("Mask feather in pixels."),
      opacity: z.number().min(0).max(100).optional().default(100).describe("Mask opacity (0-100)."),
      expansion: z.number().optional().default(0).describe("Mask expansion in pixels."),
      inverted: z.boolean().optional().default(false).describe("Invert mask.")
    },
    async ({ compName, layer, name, shapeType, rect, vertices, mode, feather, opacity, expansion, inverted }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const safeName = escapeJsxString(name);
      const modeMap = {
        add: "MaskMode.ADD",
        subtract: "MaskMode.SUBTRACT",
        intersect: "MaskMode.INTERSECT",
        difference: "MaskMode.DIFFERENCE",
        none: "MaskMode.NONE"
      };

      const rectJson = rect ? JSON.stringify(rect) : "null";
      const vertsJson = vertices ? JSON.stringify(vertices) : "null";

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var parade = lyr.property("ADBE Mask Parade");
        if (!parade) throw new Error("Layer '" + lyr.name + "' does not support masks.");

        var maskAtom = parade.addProperty("ADBE Mask Atom");
        maskAtom.name = "${safeName}";

        var r = ${rectJson} || [0, 0, lyr.width || comp.width, lyr.height || comp.height];
        var rx = r[0], ry = r[1], rw = r[2], rh = r[3];
        var sh = new Shape();

        if ("${shapeType}" === "polygon" && ${vertsJson}) {
          sh.vertices = ${vertsJson};
          sh.closed = true;
        } else if ("${shapeType}" === "ellipse") {
          var cx = rx + rw / 2;
          var cy = ry + rh / 2;
          var radX = rw / 2;
          var radY = rh / 2;
          var k = 0.5522847;
          sh.vertices = [[cx, cy - radY], [cx + radX, cy], [cx, cy + radY], [cx - radX, cy]];
          sh.inTangents = [[-radX * k, 0], [0, -radY * k], [radX * k, 0], [0, radY * k]];
          sh.outTangents = [[radX * k, 0], [0, radY * k], [-radX * k, 0], [0, -radY * k]];
          sh.closed = true;
        } else {
          sh.vertices = [[rx, ry], [rx + rw, ry], [rx + rw, ry + rh], [rx, ry + rh]];
          sh.closed = true;
        }

        maskAtom.property("ADBE Mask Shape").setValue(sh);
        maskAtom.maskMode = ${modeMap[mode]};
        maskAtom.inverted = ${Boolean(inverted)};
        maskAtom.property("ADBE Mask Feather").setValue([${feather}, ${feather}]);
        maskAtom.property("ADBE Mask Opacity").setValue(${opacity});
        maskAtom.property("ADBE Mask Offset").setValue(${expansion});

        return {
          layer: lyr.name,
          maskName: maskAtom.name,
          maskIndex: maskAtom.propertyIndex,
          shapeType: "${shapeType}",
          mode: "${mode}"
        };
        `,
        { undoGroupName: `MCP: Create Mask (${name})` }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_precompose_layers",
    "Precompose one or more layers in a composition into a new nested CompItem.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layers: z
        .array(layerIdentifierSchema)
        .min(1)
        .describe("Array of layer indices or names to precompose."),
      precompName: z.string().min(1).describe("Name of the newly created precomposition."),
      moveAllAttributes: z
        .boolean()
        .optional()
        .default(true)
        .describe("If true, move all attributes into the new composition.")
    },
    async ({ compName, layers, precompName, moveAllAttributes }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safePrecomp = escapeJsxString(precompName);
      const layerArgsJson = JSON.stringify(layers);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var targets = ${layerArgsJson};
        var indices = [];
        for (var i = 0; i < targets.length; i++) {
          var lyr = __aeFindLayer(comp, targets[i]);
          indices.push(lyr.index);
        }
        indices.sort(function(a, b) { return a - b; });
        var newComp = comp.layers.precompose(indices, "${safePrecomp}", ${Boolean(moveAllAttributes)});
        return {
          parentComp: comp.name,
          precomp: __aeSerializeComp(newComp, false),
          precomposedLayerIndices: indices
        };
        `,
        { undoGroupName: `MCP: Precompose (${precompName})` }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_add_markers",
    "Add one or more timeline markers (beat markers, lyric cues, or section notes) to a composition or a specific layer.",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      layer: layerIdentifierSchema
        .optional()
        .describe("Optional layer index or name. Omit to add composition-level markers."),
      markers: z
        .array(
          z.object({
            time: z.number().min(0).describe("Marker timestamp in seconds."),
            comment: z.string().default("").describe("Marker comment / lyric / beat label."),
            duration: z.number().min(0).optional().describe("Optional marker duration in seconds."),
            label: z.number().int().min(0).max(16).optional().describe("Optional AE label color index (0-16).")
          })
        )
        .min(1)
        .describe("List of markers to insert.")
    },
    async ({ compName, layer, markers }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg =
        layer === undefined
          ? "null"
          : typeof layer === "number"
            ? layer
            : `"${escapeJsxString(layer)}"`;
      const markersJson = JSON.stringify(markers);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var targetLayer = ${layerArg} !== null ? __aeFindLayer(comp, ${layerArg}) : null;
        var markerProp = targetLayer ? targetLayer.property("ADBE Marker") : comp.markerProperty;
        if (!markerProp) throw new Error("Marker property not available on target.");

        var list = ${markersJson};
        for (var i = 0; i < list.length; i++) {
          var m = list[i];
          var mv = new MarkerValue(m.comment || "");
          if (typeof m.duration === "number") mv.duration = m.duration;
          if (typeof m.label === "number") mv.label = m.label;
          markerProp.setValueAtTime(m.time, mv);
        }

        return {
          comp: comp.name,
          target: targetLayer ? targetLayer.name : "Composition",
          addedCount: list.length
        };
        `,
        { undoGroupName: "MCP: Add Markers" }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_analyze_audio_beats",
    "Analyze an audio or video file with FFmpeg to detect BPM, beat onset timestamps, and optionally place beat markers in After Effects 2022.",
    {
      filePath: z.string().describe("Absolute path to the audio or video file."),
      minIntervalSec: z
        .number()
        .positive()
        .optional()
        .default(0.28)
        .describe("Minimum time between detected beat peaks in seconds."),
      addMarkersToComp: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, automatically add beat markers into the target After Effects composition."),
      compName: z.string().optional().describe("Target composition name if addMarkersToComp=true."),
      layer: layerIdentifierSchema
        .optional()
        .describe("Optional layer index/name to place beat markers on instead of the composition.")
    },
    async ({ filePath, minIntervalSec, addMarkersToComp, compName, layer }) => {
      const analysis = await analyzeAudioFileWithFfmpeg(filePath, minIntervalSec);

      let markerResult = null;
      if (addMarkersToComp && analysis.beatTimestamps.length > 0) {
        const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
        const layerArg =
          layer === undefined
            ? "null"
            : typeof layer === "number"
              ? layer
              : `"${escapeJsxString(layer)}"`;
        const beatsJson = JSON.stringify(analysis.beatTimestamps);

        markerResult = await runExtendScript(
          `
          var comp = __aeFindComp(${safeComp});
          var targetLayer = ${layerArg} !== null ? __aeFindLayer(comp, ${layerArg}) : null;
          var markerProp = targetLayer ? targetLayer.property("ADBE Marker") : comp.markerProperty;
          var beats = ${beatsJson};
          for (var i = 0; i < beats.length; i++) {
            var mv = new MarkerValue("Beat " + (i + 1));
            markerProp.setValueAtTime(beats[i], mv);
          }
          return {
            comp: comp.name,
            target: targetLayer ? targetLayer.name : "Composition",
            markersAdded: beats.length
          };
          `,
          { undoGroupName: "MCP: Add Audio Beat Markers" }
        );
      }

      return jsonResult({
        filePath,
        ...analysis,
        markerResult
      });
    }
  );

  server.tool(
    "ae_preview_frame",
    "Render one or more preview frames from a composition to PNG files using comp.saveFrameToPng() for visual QA inspection.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      timestamps: z
        .array(z.number().min(0))
        .min(1)
        .max(20)
        .describe("Array of timestamps in seconds to capture as PNG stills."),
      outputDir: z
        .string()
        .describe("Directory path where the rendered PNG preview frames will be saved."),
      prefix: z
        .string()
        .optional()
        .default("preview")
        .describe("Filename prefix for saved PNG frames.")
    },
    async ({ compName, timestamps, outputDir, prefix }) => {
      await fs.mkdir(outputDir, { recursive: true });
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safeDir = escapeJsxString(outputDir.replace(/\\/g, "/"));
      const safePrefix = escapeJsxString(prefix);
      const timesJson = JSON.stringify(timestamps);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var times = ${timesJson};
        var files = [];
        for (var i = 0; i < times.length; i++) {
          var t = times[i];
          var clamped = Math.max(0, Math.min(comp.duration - (1 / comp.frameRate), t));
          var filePath = "${safeDir}/${safePrefix}_" + i + "_" + clamped.toFixed(2) + "s.png";
          var outFile = new File(filePath);
          comp.saveFrameToPng(clamped, outFile);
          files.push({
            requestedTime: t,
            capturedTime: Number(clamped.toFixed(3)),
            path: outFile.fsName
          });
        }
        return {
          comp: comp.name,
          width: comp.width,
          height: comp.height,
          frames: files
        };
        `,
        { timeoutMs: 60000 }
      );
      return jsonResult(data);
    }
  );
}
