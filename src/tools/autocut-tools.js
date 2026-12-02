import { execFile } from "node:child_process";
import fs from "node:fs/promises";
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

/**
 * Parses FFmpeg silencedetect stderr output into speech segments.
 */
export function parseSilenceDetectToSpeechSegments(
  stderr,
  totalDuration,
  { paddingSec = 0.1, minSpeechSec = 0.15 } = {}
) {
  const silences = [];
  let currentStart = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*([0-9.]+)/);
    if (startMatch) {
      currentStart = Number(startMatch[1]);
      continue;
    }
    const endMatch = line.match(/silence_end:\s*([0-9.]+)/);
    if (endMatch) {
      const endVal = Number(endMatch[1]);
      silences.push({
        start: currentStart !== null ? currentStart : 0,
        end: endVal
      });
      currentStart = null;
    }
  }

  if (currentStart !== null) {
    silences.push({ start: currentStart, end: totalDuration });
  }

  // Invert silences into speech segments
  const rawSegments = [];
  let cursor = 0;
  for (const s of silences) {
    if (s.start > cursor) {
      rawSegments.push({ start: cursor, end: s.start });
    }
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < totalDuration) {
    rawSegments.push({ start: cursor, end: totalDuration });
  }

  // Apply padding and merge overlapping/adjacent segments
  const padded = [];
  for (const seg of rawSegments) {
    if (seg.end - seg.start < minSpeechSec) continue;
    const start = Math.max(0, seg.start - paddingSec);
    const end = Math.min(totalDuration, seg.end + paddingSec);
    if (padded.length > 0 && start <= padded[padded.length - 1].end) {
      padded[padded.length - 1].end = Math.max(padded[padded.length - 1].end, end);
    } else {
      padded.push({ start: Number(start.toFixed(3)), end: Number(end.toFixed(3)) });
    }
  }

  return padded;
}

/**
 * Parses standard SubRip (.srt) text into [{ index, start, end, text }].
 */
export function parseSrt(srtContent) {
  const blocks = srtContent.trim().split(/\r?\n\s*\r?\n/);
  const items = [];

  const toSeconds = (ts) => {
    const m = ts.trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
    if (!m) return null;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
  };

  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trimEnd());
    if (lines.length < 2) continue;
    const timeLineIdx = lines[0].includes("-->") ? 0 : 1;
    const timeLine = lines[timeLineIdx];
    if (!timeLine || !timeLine.includes("-->")) continue;

    const [rawStart, rawEnd] = timeLine.split("-->");
    const start = toSeconds(rawStart);
    const end = toSeconds(rawEnd.trim().split(/\s+/)[0]);
    if (start === null || end === null || end <= start) continue;

    const text = lines.slice(timeLineIdx + 1).join("\r").trim();
    if (!text) continue;

    items.push({
      index: items.length + 1,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text
    });
  }

  return items;
}

async function detectAudioDurationAndSilences(filePath, noiseDb, minSilenceSec) {
  const ffmpegBin = process.env.FFMPEG_PATH || "ffmpeg";
  try {
    const { stderr } = await execFileAsync(
      ffmpegBin,
      [
        "-i",
        filePath,
        "-af",
        `silencedetect=noise=${noiseDb}dB:d=${minSilenceSec}`,
        "-f",
        "null",
        "-"
      ],
      { windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
    );
    return stderr;
  } catch (err) {
    // ffmpeg exits 0 on -f null -, but if it threw with stderr, inspect it
    if (err.stderr && err.stderr.includes("Duration:")) {
      return err.stderr;
    }
    throw new Error(`FFmpeg failed: ${err.message}`);
  }
}

function parseDurationFromFfmpeg(stderr) {
  const m = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}\.\d+)/);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export function registerAutoCutAndCaptionTools(server) {
  server.tool(
    "ae_auto_cut_silence",
    "Analyze a video/audio file with local FFmpeg silencedetect and automatically jump-cut silent pauses in After Effects 2022.",
    {
      filePath: z.string().describe("Absolute path to the video or audio file."),
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      noiseDb: z
        .number()
        .max(0)
        .optional()
        .default(-35)
        .describe("Silence threshold in dB (e.g. -35)."),
      minSilenceSec: z
        .number()
        .positive()
        .optional()
        .default(0.35)
        .describe("Minimum silence duration in seconds to cut."),
      paddingSec: z
        .number()
        .min(0)
        .optional()
        .default(0.1)
        .describe("Padding in seconds kept before and after each spoken segment."),
      rippleDelete: z
        .boolean()
        .optional()
        .default(true)
        .describe("If true, close gaps between spoken segments (jump-cut)."),
      startAtTime: z
        .number()
        .min(0)
        .optional()
        .default(0)
        .describe("Timeline start time in seconds where the cut segments begin.")
    },
    async ({ filePath, compName, noiseDb, minSilenceSec, paddingSec, rippleDelete, startAtTime }) => {
      await fs.access(filePath);
      const stderr = await detectAudioDurationAndSilences(filePath, noiseDb, minSilenceSec);
      const totalDuration = parseDurationFromFfmpeg(stderr);
      if (!totalDuration) {
        throw new Error("Could not determine media duration from FFmpeg output.");
      }

      const segments = parseSilenceDetectToSpeechSegments(stderr, totalDuration, {
        paddingSec
      });
      if (segments.length === 0) {
        return jsonResult({
          message: "No speech segments detected above threshold.",
          totalDuration,
          segments: []
        });
      }

      const safePath = escapeJsxString(filePath.replace(/\\/g, "/"));
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const segsJson = JSON.stringify(segments);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var f = new File("${safePath}");
        var item = null;
        for (var i = 1; i <= app.project.numItems; i++) {
          var it = app.project.item(i);
          if (it instanceof FootageItem && it.file && it.file.fsName.toLowerCase() === f.fsName.toLowerCase()) {
            item = it;
            break;
          }
        }
        if (!item) {
          item = app.project.importFile(new ImportOptions(f));
        }

        var segments = ${segsJson};
        var cursor = ${startAtTime};
        var createdLayers = [];

        for (var s = 0; s < segments.length; s++) {
          var seg = segments[s];
          var lyr = comp.layers.add(item);
          lyr.name = item.name + " [Cut " + (s + 1) + "]";
          if (${Boolean(rippleDelete)}) {
            lyr.startTime = cursor - seg.start;
            lyr.inPoint = cursor;
            lyr.outPoint = cursor + (seg.end - seg.start);
            cursor = lyr.outPoint;
          } else {
            lyr.startTime = ${startAtTime};
            lyr.inPoint = ${startAtTime} + seg.start;
            lyr.outPoint = ${startAtTime} + seg.end;
          }
          createdLayers.push({
            index: lyr.index,
            name: lyr.name,
            inPoint: lyr.inPoint,
            outPoint: lyr.outPoint
          });
        }

        return {
          comp: comp.name,
          originalDuration: ${totalDuration},
          newDuration: ${Boolean(rippleDelete)} ? Number((cursor - ${startAtTime}).toFixed(3)) : ${totalDuration},
          totalCuts: createdLayers.length,
          layers: createdLayers
        };
        `,
        { undoGroupName: "MCP: Auto-Cut Silence", timeoutMs: 60000 }
      );

      return jsonResult(data);
    }
  );

  server.tool(
    "ae_import_srt_captions",
    "Import a local .srt subtitle file as styled TextLayers in After Effects 2022.",
    {
      srtPath: z.string().describe("Absolute path to the .srt subtitle file."),
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      fontSize: z.number().positive().optional().default(64).describe("Subtitle font size in px."),
      yPositionRatio: z
        .number()
        .min(0.1)
        .max(0.95)
        .optional()
        .default(0.78)
        .describe("Vertical position ratio (0.78 = lower portrait safe zone)."),
      textColor: z
        .array(z.number().min(0).max(1))
        .length(3)
        .optional()
        .default([1, 1, 1])
        .describe("RGB text fill color in [0, 1].")
    },
    async ({ srtPath, compName, fontSize, yPositionRatio, textColor }) => {
      const rawSrt = await fs.readFile(srtPath, "utf8");
      const captions = parseSrt(rawSrt);
      if (captions.length === 0) {
        throw new Error(`No valid subtitle entries found in ${srtPath}`);
      }

      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const captionsJson = JSON.stringify(captions);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var captions = ${captionsJson};
        var posY = comp.height * ${yPositionRatio};
        var posX = comp.width / 2;
        var count = 0;

        for (var i = 0; i < captions.length; i++) {
          var cap = captions[i];
          var lyr = comp.layers.addText(cap.text);
          lyr.name = "Sub " + cap.index;
          lyr.inPoint = cap.start;
          lyr.outPoint = cap.end;

          var textProp = lyr.property("ADBE Text Properties").property("ADBE Text Document");
          var doc = textProp.value;
          doc.fontSize = ${fontSize};
          doc.applyFill = true;
          doc.fillColor = [${textColor.join(", ")}];
          doc.justification = ParagraphJustification.CENTER_JUSTIFY;
          try { doc.font = "SegoeUI-Semibold"; } catch (e) {}
          textProp.setValue(doc);

          var tr = lyr.property("ADBE Transform Group");
          tr.property("ADBE Position").setValue([posX, posY]);
          count++;
        }

        return {
          comp: comp.name,
          importedCaptions: count
        };
        `,
        { undoGroupName: "MCP: Import SRT Captions", timeoutMs: 60000 }
      );

      return jsonResult(data);
    }
  );
}
