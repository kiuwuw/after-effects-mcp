import { z } from "zod";
import { runExtendScript } from "../ae-runner.js";
import { escapeJsxString } from "../jsx-helpers.js";

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
  };
}

const layerIdentifierSchema = z
  .union([z.number().int().min(1), z.string().min(1)])
  .describe("1-based layer index or exact layer name.");

const rgbSchema = z
  .array(z.number().min(0).max(1))
  .length(3)
  .describe("Normalized RGB array [r, g, b] in 0..1 range.");

export function registerGeneratorTools(server) {
  // 1. ae_build_camera_and_null_rig
  server.tool(
    "ae_build_camera_and_null_rig",
    "Builds a 3-Null Cascading Camera Rig (CTRL_Root_Drift -> CTRL_Mid_Push -> CTRL_Child_Lift -> Camera), a 2-Null 3D Object Rig, or a Bento Grid Pan/Zoom Master Null in 1 call with Asymmetric Speed Graph (33.33% -> 100%).",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      rigType: z
        .enum(["camera_3null", "object_2null", "bento_master"])
        .default("camera_3null")
        .describe("Type of rig to build."),
      prefix: z.string().default("RIG").describe("Layer name prefix."),
      startTime: z.number().default(0).describe("Start time in seconds."),
      duration: z.number().positive().default(4).describe("Move duration in seconds."),
      pushZ: z.number().default(-220).describe("Z-axis push distance for camera/object rig."),
      panOffset: z
        .array(z.number())
        .length(2)
        .default([0, -140])
        .describe("[dx, dy] pan offset for mid/child or Bento master."),
      zoomScale: z.number().positive().default(125).describe("Target uniform zoom scale for Bento master.")
    },
    async ({ compName, rigType, prefix, startTime, duration, pushZ, panOffset, zoomScale }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safePrefix = escapeJsxString(prefix);
      const script = `
        var comp = __aeFindComp(${compArg});
        var w = comp.width;
        var h = comp.height;
        var cx = w / 2;
        var cy = h / 2;
        var t0 = ${startTime};
        var t1 = t0 + ${duration};
        var tm = t0 + (${duration} * 0.25);

        function applyAsym1D(prop) {
          var eOut = [new KeyframeEase(0, 33.33)];
          var eIn = [new KeyframeEase(0, 100)];
          for (var k = 1; k <= prop.numKeys; k++) {
            prop.setTemporalEaseAtKey(k, eIn, eOut);
          }
        }
        function applyAsymMulti(prop) {
          var eOut = new KeyframeEase(0, 33.33);
          var eIn = new KeyframeEase(0, 100);
          for (var k = 1; k <= prop.numKeys; k++) {
            prop.setTemporalEaseAtKey(k, [eIn], [eOut]);
          }
        }

        var created = [];
        if ("${rigType}" === "camera_3null") {
          var rootNull = comp.layers.addNull();
          rootNull.name = "${safePrefix}_CTRL_Root_Drift";
          rootNull.threeDLayer = true;
          rootNull.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy, 0]);

          var midNull = comp.layers.addNull();
          midNull.name = "${safePrefix}_CTRL_Mid_Push";
          midNull.threeDLayer = true;
          midNull.parent = rootNull;
          midNull.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0, 0]);

          var childNull = comp.layers.addNull();
          childNull.name = "${safePrefix}_CTRL_Child_Lift";
          childNull.threeDLayer = true;
          childNull.parent = midNull;
          childNull.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0, 0]);

          var cam = comp.layers.addCamera("${safePrefix}_Render_Camera", [cx, cy]);
          cam.parent = childNull;
          cam.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0, -1500]);

          var rootPos = rootNull.property("ADBE Transform Group").property("ADBE Position");
          rootPos.setValueAtTime(t0, [cx, cy, 0]);
          rootPos.setValueAtTime(t1, [cx, cy, ${pushZ * 0.35}]);

          var midPos = midNull.property("ADBE Transform Group").property("ADBE Position");
          midPos.setValueAtTime(t0, [0, 0, 0]);
          midPos.setValueAtTime(t0 + (${duration} * 0.65), [${panOffset[0]}, 0, ${pushZ * 0.65}]);
          applyAsymMulti(midPos);

          var childPos = childNull.property("ADBE Transform Group").property("ADBE Position");
          childPos.setValueAtTime(tm, [0, 0, 0]);
          childPos.setValueAtTime(t1, [0, ${panOffset[1]}, 0]);
          applyAsymMulti(childPos);

          created.push(rootNull.name, midNull.name, childNull.name, cam.name);
        } else if ("${rigType}" === "object_2null") {
          var objRoot = comp.layers.addNull();
          objRoot.name = "${safePrefix}_OBJ_Root_Drift";
          objRoot.threeDLayer = true;
          objRoot.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy, 0]);

          var objChild = comp.layers.addNull();
          objChild.name = "${safePrefix}_OBJ_Child_Pivot";
          objChild.threeDLayer = true;
          objChild.parent = objRoot;
          objChild.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0, 0]);

          var ry = objRoot.property("ADBE Transform Group").property("ADBE Rotate Y");
          ry.setValueAtTime(t0, -12);
          ry.setValueAtTime(t1, 8);
          applyAsym1D(ry);

          var rx = objChild.property("ADBE Transform Group").property("ADBE Rotate X");
          rx.setValueAtTime(t0, 14);
          rx.setValueAtTime(t0 + (${duration} * 0.6), 0);
          applyAsym1D(rx);

          created.push(objRoot.name, objChild.name);
        } else {
          var bentoNull = comp.layers.addNull();
          bentoNull.name = "${safePrefix}_CTRL_Bento_Master";
          var bPos = bentoNull.property("ADBE Transform Group").property("ADBE Position");
          var bSca = bentoNull.property("ADBE Transform Group").property("ADBE Scale");
          bPos.setValueAtTime(t0, [cx, cy]);
          bPos.setValueAtTime(t1, [cx + ${panOffset[0]}, cy + ${panOffset[1]}]);
          applyAsymMulti(bPos);
          bSca.setValueAtTime(t0, [100, 100]);
          bSca.setValueAtTime(t1, [${zoomScale}, ${zoomScale}]);
          var eOut2 = [new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33)];
          var eIn2 = [new KeyframeEase(0, 100), new KeyframeEase(0, 100), new KeyframeEase(0, 100)];
          bSca.setTemporalEaseAtKey(1, eIn2, eOut2);
          bSca.setTemporalEaseAtKey(2, eIn2, eOut2);
          created.push(bentoNull.name);
        }
        return { compName: comp.name, rigType: "${rigType}", createdLayers: created };
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );

  // 2. ae_build_vox_component
  server.tool(
    "ae_build_vox_component",
    "Builds Vox/Johnny Harris editorial components in 1 call: 'highlighter' (newspaper document quote highlight + pop-out), 'map_route' (Trim Paths route + 2-keyframe overshoot pins + radar pulse), 'bar_chart' (focus vs context animated bars + axes), or 'timeline_ruler' (scrolling year tick ruler).",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      componentType: z
        .enum(["highlighter", "map_route", "bar_chart", "timeline_ruler"])
        .describe("Vox editorial component type to construct."),
      prefix: z.string().default("VOX").describe("Layer name prefix."),
      startTime: z.number().default(0).describe("Start time in seconds."),
      duration: z.number().positive().default(2.5).describe("Animation duration in seconds."),
      position: z.array(z.number()).length(2).optional().describe("Center [x, y] position (defaults to comp center)."),
      headline: z.string().default("ARCHIVE EVIDENCE #402").describe("Primary quote, chart title, or header text."),
      subtext: z.string().default("SOURCE: DEPARTMENT OF TREASURY REPORT · 2026").describe("Source citation or subtitle."),
      accentColor: rgbSchema.default([1.0, 0.902, 0.0]).describe("Highlight/accent RGB color (defaults to Vox Yellow #FFE600)."),
      darkMode: z.boolean().default(false).describe("If true, uses Johnny Harris dark investigative slate palette; otherwise warm editorial paper."),
      posterizeFps: z.number().min(0).max(60).default(12).describe("If > 0, adds Posterize Time effect to tactile elements (e.g. 12 fps)."),
      routePoints: z
        .array(z.array(z.number()).length(2))
        .optional()
        .describe("For map_route: array of [x, y] comp coordinates (minimum 2 points)."),
      routeLabels: z.array(z.string()).optional().describe("For map_route: city/waypoint labels."),
      chartData: z
        .array(
          z.object({
            label: z.string(),
            value: z.number(),
            isFocus: z.boolean().optional()
          })
        )
        .optional()
        .describe("For bar_chart: array of bars ({ label, value, isFocus })."),
      startYear: z.number().int().default(1990).describe("For timeline_ruler: starting year."),
      endYear: z.number().int().default(2025).describe("For timeline_ruler: ending year.")
    },
    async ({
      compName,
      componentType,
      prefix,
      startTime,
      duration,
      position,
      headline,
      subtext,
      accentColor,
      darkMode,
      posterizeFps,
      routePoints,
      routeLabels,
      chartData,
      startYear,
      endYear
    }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safePrefix = escapeJsxString(prefix);
      const safeHead = escapeJsxString(headline);
      const safeSub = escapeJsxString(subtext);
      const posJson = position ? JSON.stringify(position) : "null";
      const accJson = JSON.stringify(accentColor);
      const ptsJson = JSON.stringify(
        routePoints && routePoints.length >= 2
          ? routePoints
          : [
              [520, 620],
              [960, 440],
              [1400, 520]
            ]
      );
      const lblsJson = JSON.stringify(routeLabels && routeLabels.length ? routeLabels : ["ORIGIN", "HUB", "TARGET"]);
      const chartJson = JSON.stringify(
        chartData && chartData.length
          ? chartData
          : [
              { label: "2022", value: 42, isFocus: false },
              { label: "2023", value: 58, isFocus: false },
              { label: "2024", value: 74, isFocus: false },
              { label: "2025", value: 96, isFocus: true }
            ]
      );

      const script = `
        var comp = __aeFindComp(${compArg});
        var posInput = ${posJson};
        var cx = posInput ? posInput[0] : (comp.width / 2);
        var cy = posInput ? posInput[1] : (comp.height / 2);
        var t0 = ${startTime};
        var dur = ${duration};
        var acc = ${accJson};
        var isDark = ${darkMode ? "true" : "false"};
        var cardFill = isDark ? [0.09, 0.11, 0.15] : [0.957, 0.945, 0.918];
        var inkColor = isDark ? [0.96, 0.97, 0.98] : [0.08, 0.08, 0.08];
        var mutedColor = isDark ? [0.25, 0.30, 0.38] : [0.72, 0.70, 0.66];
        var created = [];

        function ease1D(prop) {
          var eOut = [new KeyframeEase(0, 33.33)];
          var eIn = [new KeyframeEase(0, 100)];
          for (var k = 1; k <= prop.numKeys; k++) prop.setTemporalEaseAtKey(k, eIn, eOut);
        }
        function easeScale(prop) {
          var eOut = [new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33)];
          var eIn = [new KeyframeEase(0, 100), new KeyframeEase(0, 100), new KeyframeEase(0, 100)];
          for (var k = 1; k <= prop.numKeys; k++) prop.setTemporalEaseAtKey(k, eIn, eOut);
        }
        function makeCleanText(txt, fontName, sizePx, colorRgb, justify, posXY) {
          var tl = comp.layers.addText(txt);
          var tp = tl.property("ADBE Text Properties").property("ADBE Text Document");
          var td = tp.value;
          td.font = fontName;
          td.fontSize = sizePx;
          td.applyStroke = false;
          td.applyFill = true;
          td.fillColor = colorRgb;
          td.justification = justify;
          tp.setValue(td);
          var sr = tl.sourceRectAtTime(t0, false);
          var ax = (justify === ParagraphJustification.CENTER_JUSTIFY) ? (sr.left + sr.width / 2) : sr.left;
          var ay = sr.top + sr.height / 2;
          tl.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([ax, ay]);
          tl.property("ADBE Transform Group").property("ADBE Position").setValue(posXY);
          tl.property("ADBE Transform Group").property("ADBE Scale").setValue([100, 100]);
          return tl;
        }

        if ("${componentType}" === "highlighter") {
          var cardW = 860;
          var cardH = 260;
          var card = comp.layers.addShape();
          card.name = "${safePrefix}_Doc_Card";
          card.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
          var cg = card.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var cr = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
          cr.property("ADBE Vector Rect Size").setValue([cardW, cardH]);
          cr.property("ADBE Vector Rect Roundness").setValue(12);
          var cst = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          cst.property("ADBE Vector Stroke Color").setValue(mutedColor);
          cst.property("ADBE Vector Stroke Width").setValue(2);
          var cfl = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
          cfl.property("ADBE Vector Fill Color").setValue(cardFill);

          var cSca = card.property("ADBE Transform Group").property("ADBE Scale");
          cSca.setValueAtTime(t0, [92, 92]);
          cSca.setValueAtTime(t0 + 0.45, [100, 100]);
          easeScale(cSca);
          created.push(card.name);

          // Highlighter sweep bar via Trim Paths
          var hl = comp.layers.addShape();
          hl.name = "${safePrefix}_Highlighter_Sweep";
          hl.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy - 18]);
          var hlg = hl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var hlp = hlg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
          var s = new Shape();
          s.vertices = [[-360, 0], [360, 0]];
          s.closed = false;
          hlp.property("ADBE Vector Shape").setValue(s);
          var hlst = hlg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          hlst.property("ADBE Vector Stroke Color").setValue(acc);
          hlst.property("ADBE Vector Stroke Width").setValue(58);
          var trim = hlg.property("ADBE Vectors Group").addProperty("ADBE Vector Filter - Trim");
          var trimEnd = trim.property("ADBE Vector Trim End");
          trimEnd.setValueAtTime(t0 + 0.25, 0);
          trimEnd.setValueAtTime(t0 + 0.25 + (dur * 0.45), 100);
          ease1D(trimEnd);
          hl.property("ADBE Transform Group").property("ADBE Opacity").setValue(isDark ? 35 : 85);
          if (!isDark) {
            hl.blendingMode = BlendingMode.MULTIPLY;
          }
          if (${posterizeFps} > 0) {
            var pt = hl.property("ADBE Effect Parade").addProperty("ADBE Posterize Time");
            if (pt) pt.property(1).setValue(${posterizeFps});
          }
          created.push(hl.name);

          var headLayer = makeCleanText("${safeHead}", "Georgia-Bold", 38, inkColor, ParagraphJustification.CENTER_JUSTIFY, [cx, cy - 18]);
          headLayer.name = "${safePrefix}_Quote_Text";
          var subLayer = makeCleanText("${safeSub}", "Consolas", 18, mutedColor, ParagraphJustification.CENTER_JUSTIFY, [cx, cy + 68]);
          subLayer.name = "${safePrefix}_Citation_Text";
          created.push(headLayer.name, subLayer.name);
        } else if ("${componentType}" === "map_route") {
          var pts = ${ptsJson};
          var lbls = ${lblsJson};
          var routeLayer = comp.layers.addShape();
          routeLayer.name = "${safePrefix}_Map_Route_Line";
          routeLayer.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
          var rg = routeLayer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var rsh = rg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
          var rs = new Shape();
          rs.vertices = pts;
          rs.closed = false;
          rsh.property("ADBE Vector Shape").setValue(rs);
          var rst = rg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          rst.property("ADBE Vector Stroke Color").setValue(acc);
          rst.property("ADBE Vector Stroke Width").setValue(6);
          var rTrim = rg.property("ADBE Vectors Group").addProperty("ADBE Vector Filter - Trim");
          var rEnd = rTrim.property("ADBE Vector Trim End");
          rEnd.setValueAtTime(t0, 0);
          rEnd.setValueAtTime(t0 + dur, 100);
          ease1D(rEnd);
          created.push(routeLayer.name);

          for (var i = 0; i < pts.length; i++) {
            var ptTime = t0 + (dur * (i / Math.max(1, pts.length - 1)));
            var pin = comp.layers.addShape();
            pin.name = "${safePrefix}_Map_Pin_" + (i + 1);
            pin.property("ADBE Transform Group").property("ADBE Position").setValue(pts[i]);
            var pg = pin.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var pel = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Ellipse");
            pel.property("ADBE Vector Ellipse Size").setValue([26, 26]);
            var pst = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
            pst.property("ADBE Vector Stroke Color").setValue([1, 1, 1]);
            pst.property("ADBE Vector Stroke Width").setValue(4);
            var pfl = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
            pfl.property("ADBE Vector Fill Color").setValue(acc);

            // 2-Keyframe Bezier Overshoot on Pin Scale
            var pSca = pin.property("ADBE Transform Group").property("ADBE Scale");
            pSca.setValueAtTime(ptTime, [0, 0]);
            pSca.setValueAtTime(ptTime + 0.48, [100, 100]);
            var ovOut = new KeyframeEase(340, 45.4);
            var ovIn = new KeyframeEase(-105, 70.8);
            pSca.setTemporalEaseAtKey(1, [ovOut, ovOut, ovOut], [ovOut, ovOut, ovOut]);
            pSca.setTemporalEaseAtKey(2, [ovIn, ovIn, ovIn], [ovIn, ovIn, ovIn]);
            created.push(pin.name);

            var lblText = (i < lbls.length) ? lbls[i] : ("WP_" + (i + 1));
            var pinLbl = makeCleanText(lblText, "Consolas", 22, inkColor, ParagraphJustification.CENTER_JUSTIFY, [pts[i][0], pts[i][1] - 36]);
            pinLbl.name = "${safePrefix}_Pin_Label_" + (i + 1);
            var lOp = pinLbl.property("ADBE Transform Group").property("ADBE Opacity");
            lOp.setValueAtTime(ptTime, 0);
            lOp.setValueAtTime(ptTime + 0.25, 100);
            created.push(pinLbl.name);
          }
        } else if ("${componentType}" === "bar_chart") {
          var data = ${chartJson};
          var chartW = 760;
          var chartH = 340;
          var baseX = cx - chartW / 2;
          var baseY = cy + chartH / 2;
          var maxVal = 1;
          for (var m = 0; m < data.length; m++) {
            if (data[m].value > maxVal) maxVal = data[m].value;
          }

          var axis = comp.layers.addShape();
          axis.name = "${safePrefix}_Chart_Axis";
          axis.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
          var ag = axis.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var ash = ag.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
          var as = new Shape();
          as.vertices = [[baseX, baseY - chartH], [baseX, baseY], [baseX + chartW, baseY]];
          as.closed = false;
          ash.property("ADBE Vector Shape").setValue(as);
          var ast = ag.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          ast.property("ADBE Vector Stroke Color").setValue(mutedColor);
          ast.property("ADBE Vector Stroke Width").setValue(3);
          created.push(axis.name);

          var titleL = makeCleanText("${safeHead}", "Georgia-Bold", 34, inkColor, ParagraphJustification.LEFT_JUSTIFY, [baseX, baseY - chartH - 48]);
          titleL.name = "${safePrefix}_Chart_Title";
          created.push(titleL.name);

          var slotW = chartW / data.length;
          var barW = Math.min(96, slotW * 0.55);
          for (var b = 0; b < data.length; b++) {
            var item = data[b];
            var bh = Math.max(8, (item.value / maxVal) * (chartH - 30));
            var bx = baseX + (b + 0.5) * slotW;
            var bt = t0 + 0.15 + (b * 0.1);

            var bar = comp.layers.addShape();
            bar.name = "${safePrefix}_Bar_" + item.label;
            bar.property("ADBE Transform Group").property("ADBE Position").setValue([bx, baseY]);
            var bg = bar.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var bsh = bg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
            var bs = new Shape();
            bs.vertices = [[0, 0], [0, -bh]];
            bs.closed = false;
            bsh.property("ADBE Vector Shape").setValue(bs);
            var bst = bg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
            bst.property("ADBE Vector Stroke Color").setValue(item.isFocus ? acc : mutedColor);
            bst.property("ADBE Vector Stroke Width").setValue(barW);
            var bTrim = bg.property("ADBE Vectors Group").addProperty("ADBE Vector Filter - Trim");
            var bEnd = bTrim.property("ADBE Vector Trim End");
            bEnd.setValueAtTime(bt, 0);
            bEnd.setValueAtTime(bt + 0.65, 100);
            ease1D(bEnd);
            created.push(bar.name);

            var xLbl = makeCleanText(item.label, "Consolas", 20, inkColor, ParagraphJustification.CENTER_JUSTIFY, [bx, baseY + 28]);
            xLbl.name = "${safePrefix}_BarLabel_" + item.label;
            var vLbl = makeCleanText(String(item.value), "Arial-BoldMT", 22, item.isFocus ? acc : inkColor, ParagraphJustification.CENTER_JUSTIFY, [bx, baseY - bh - 24]);
            vLbl.name = "${safePrefix}_BarValue_" + item.label;
            created.push(xLbl.name, vLbl.name);
          }
        } else {
          // timeline_ruler
          var rulerNull = comp.layers.addNull();
          rulerNull.name = "${safePrefix}_CTRL_Timeline_Pan";
          var rPos = rulerNull.property("ADBE Transform Group").property("ADBE Position");
          rPos.setValueAtTime(t0, [cx + 220, cy]);
          rPos.setValueAtTime(t0 + dur, [cx - 220, cy]);
          var eOutP = new KeyframeEase(0, 33.33);
          var eInP = new KeyframeEase(0, 100);
          rPos.setTemporalEaseAtKey(1, [eInP], [eOutP]);
          rPos.setTemporalEaseAtKey(2, [eInP], [eOutP]);
          created.push(rulerNull.name);

          var step = Math.max(1, Math.round((${endYear} - ${startYear}) / 5));
          var idx = 0;
          for (var yr = ${startYear}; yr <= ${endYear}; yr += step) {
            var tx = cx + (idx - 2.5) * 160;
            var yLbl = makeCleanText(String(yr), "Consolas", 24, inkColor, ParagraphJustification.CENTER_JUSTIFY, [tx, cy]);
            yLbl.name = "${safePrefix}_Year_" + yr;
            yLbl.parent = rulerNull;
            created.push(yLbl.name);
            idx++;
          }
        }
        return { compName: comp.name, componentType: "${componentType}", createdLayers: created };
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );

  // 3. ae_build_saas_component
  server.tool(
    "ae_build_saas_component",
    "Builds SaaS UI & Tech Architecture components in 1 call: 'prompt_composer' (AI input bar + typewriter + blinking caret), 'cursor_click' (vector pointer move + click dip + ripple ring), 'code_terminal' (macOS traffic-light DevTools window + code reveal), or 'node_flowchart' (system architecture nodes + Trim Paths data flow).",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      componentType: z
        .enum(["prompt_composer", "cursor_click", "code_terminal", "node_flowchart"])
        .describe("SaaS/Tech component type to construct."),
      prefix: z.string().default("SAAS").describe("Layer name prefix."),
      startTime: z.number().default(0).describe("Start time in seconds."),
      duration: z.number().positive().default(2.2).describe("Animation duration in seconds."),
      position: z.array(z.number()).length(2).optional().describe("Center [x, y] position (defaults to comp center)."),
      promptText: z.string().default("Generate Q4 revenue projection dashboard...").describe("Text for prompt_composer or terminal title."),
      codeLines: z
        .array(z.string())
        .optional()
        .describe("For code_terminal: array of code lines to reveal."),
      nodeLabels: z
        .array(z.string())
        .optional()
        .describe("For node_flowchart: array of sequential service node labels."),
      fromPos: z.array(z.number()).length(2).optional().describe("For cursor_click: cursor start [x, y]."),
      toPos: z.array(z.number()).length(2).optional().describe("For cursor_click: cursor target click [x, y]."),
      accentColor: rgbSchema.default([0.22, 0.74, 0.97]).describe("Primary accent RGB color (defaults to #38BDF8).")
    },
    async ({
      compName,
      componentType,
      prefix,
      startTime,
      duration,
      position,
      promptText,
      codeLines,
      nodeLabels,
      fromPos,
      toPos,
      accentColor
    }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safePrefix = escapeJsxString(prefix);
      const safePrompt = escapeJsxString(promptText);
      const posJson = position ? JSON.stringify(position) : "null";
      const accJson = JSON.stringify(accentColor);
      const linesJson = JSON.stringify(
        codeLines && codeLines.length
          ? codeLines
          : [
              "const agent = new MotionEngine({ fps: 60 });",
              "await agent.compileScene('Vox_SaaS_Hybrid');",
              "return { status: '200 OK', latencyMs: 14 };"
            ]
      );
      const nodesJson = JSON.stringify(
        nodeLabels && nodeLabels.length ? nodeLabels : ["CLIENT UI", "MCP BRIDGE", "AE 2022 ENGINE"]
      );
      const fromJson = fromPos ? JSON.stringify(fromPos) : "null";
      const toJson = toPos ? JSON.stringify(toPos) : "null";

      const script = `
        var comp = __aeFindComp(${compArg});
        var posInput = ${posJson};
        var cx = posInput ? posInput[0] : (comp.width / 2);
        var cy = posInput ? posInput[1] : (comp.height / 2);
        var t0 = ${startTime};
        var dur = ${duration};
        var acc = ${accJson};
        var created = [];

        function ease1D(prop) {
          var eOut = [new KeyframeEase(0, 33.33)];
          var eIn = [new KeyframeEase(0, 100)];
          for (var k = 1; k <= prop.numKeys; k++) prop.setTemporalEaseAtKey(k, eIn, eOut);
        }
        function easeScale(prop) {
          var eOut = [new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33), new KeyframeEase(0, 33.33)];
          var eIn = [new KeyframeEase(0, 100), new KeyframeEase(0, 100), new KeyframeEase(0, 100)];
          for (var k = 1; k <= prop.numKeys; k++) prop.setTemporalEaseAtKey(k, eIn, eOut);
        }
        function makeText(txt, fontName, sizePx, colorRgb, justify, posXY) {
          var tl = comp.layers.addText(txt);
          var tp = tl.property("ADBE Text Properties").property("ADBE Text Document");
          var td = tp.value;
          td.font = fontName;
          td.fontSize = sizePx;
          td.applyStroke = false;
          td.applyFill = true;
          td.fillColor = colorRgb;
          td.justification = justify;
          tp.setValue(td);
          var sr = tl.sourceRectAtTime(t0, false);
          var ax = (justify === ParagraphJustification.CENTER_JUSTIFY) ? (sr.left + sr.width / 2) : sr.left;
          var ay = sr.top + sr.height / 2;
          tl.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([ax, ay]);
          tl.property("ADBE Transform Group").property("ADBE Position").setValue(posXY);
          tl.property("ADBE Transform Group").property("ADBE Scale").setValue([100, 100]);
          return tl;
        }

        if ("${componentType}" === "prompt_composer") {
          var pill = comp.layers.addShape();
          pill.name = "${safePrefix}_Prompt_Pill";
          pill.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
          var pg = pill.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var pr = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
          pr.property("ADBE Vector Rect Size").setValue([860, 88]);
          pr.property("ADBE Vector Rect Roundness").setValue(44);
          var pst = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          pst.property("ADBE Vector Stroke Color").setValue(acc);
          pst.property("ADBE Vector Stroke Width").setValue(2);
          var pfl = pg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
          pfl.property("ADBE Vector Fill Color").setValue([0.07, 0.08, 0.11]);
          created.push(pill.name);

          var pTxt = makeText("${safePrompt}", "ArialMT", 26, [0.95, 0.96, 0.98], ParagraphJustification.LEFT_JUSTIFY, [cx - 380, cy]);
          pTxt.name = "${safePrefix}_Prompt_Typewriter";
          var docProp = pTxt.property("ADBE Text Properties").property("ADBE Text Document");
          docProp.expression =
            "var full = \\"${safePrompt}\\";" +
            "var t = Math.max(0, time - " + t0 + ");" +
            "var n = Math.min(full.length, Math.floor((t / " + (dur * 0.85) + ") * full.length));" +
            "var cur = (Math.floor(time * 2.5) % 2 === 0) ? '|' : '';" +
            "full.substring(0, n) + cur;";
          created.push(pTxt.name);
        } else if ("${componentType}" === "cursor_click") {
          var pStart = ${fromJson} || [cx + 260, cy + 180];
          var pEnd = ${toJson} || [cx, cy];
          var tClick = t0 + (dur * 0.65);

          var ripple = comp.layers.addShape();
          ripple.name = "${safePrefix}_Click_Ripple";
          ripple.property("ADBE Transform Group").property("ADBE Position").setValue(pEnd);
          var rg = ripple.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var rel = rg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Ellipse");
          rel.property("ADBE Vector Ellipse Size").setValue([90, 90]);
          var rst = rg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          rst.property("ADBE Vector Stroke Color").setValue(acc);
          rst.property("ADBE Vector Stroke Width").setValue(3);
          var rSca = ripple.property("ADBE Transform Group").property("ADBE Scale");
          rSca.setValueAtTime(tClick, [20, 20]);
          rSca.setValueAtTime(tClick + 0.45, [150, 150]);
          easeScale(rSca);
          var rOp = ripple.property("ADBE Transform Group").property("ADBE Opacity");
          rOp.setValueAtTime(tClick - 0.02, 0);
          rOp.setValueAtTime(tClick, 95);
          rOp.setValueAtTime(tClick + 0.45, 0);
          created.push(ripple.name);

          var cur = comp.layers.addShape();
          cur.name = "${safePrefix}_Pointer_Cursor";
          var cg = cur.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var csh = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
          var cs = new Shape();
          cs.vertices = [[0, 0], [0, 32], [9, 24], [17, 38], [23, 35], [15, 21], [26, 21]];
          cs.closed = true;
          csh.property("ADBE Vector Shape").setValue(cs);
          var cst = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          cst.property("ADBE Vector Stroke Color").setValue([0.05, 0.05, 0.08]);
          cst.property("ADBE Vector Stroke Width").setValue(2);
          var cfl = cg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
          cfl.property("ADBE Vector Fill Color").setValue([1, 1, 1]);

          var cPos = cur.property("ADBE Transform Group").property("ADBE Position");
          cPos.setValueAtTime(t0, pStart);
          cPos.setValueAtTime(tClick, pEnd);
          var eOutP = new KeyframeEase(0, 33.33);
          var eInP = new KeyframeEase(0, 100);
          cPos.setTemporalEaseAtKey(1, [eInP], [eOutP]);
          cPos.setTemporalEaseAtKey(2, [eInP], [eOutP]);

          var cSca = cur.property("ADBE Transform Group").property("ADBE Scale");
          cSca.setValueAtTime(tClick - 0.05, [100, 100]);
          cSca.setValueAtTime(tClick + 0.05, [86, 86]);
          cSca.setValueAtTime(tClick + 0.18, [100, 100]);
          created.push(cur.name);
        } else if ("${componentType}" === "code_terminal") {
          var lines = ${linesJson};
          var termW = 820;
          var termH = 260;
          var term = comp.layers.addShape();
          term.name = "${safePrefix}_Terminal_Window";
          term.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
          var tg = term.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var tr = tg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
          tr.property("ADBE Vector Rect Size").setValue([termW, termH]);
          tr.property("ADBE Vector Rect Roundness").setValue(16);
          var tst = tg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
          tst.property("ADBE Vector Stroke Color").setValue([0.18, 0.21, 0.28]);
          tst.property("ADBE Vector Stroke Width").setValue(2);
          var tfl = tg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
          tfl.property("ADBE Vector Fill Color").setValue([0.06, 0.07, 0.10]);
          created.push(term.name);

          var hdr = makeText("${safePrompt}", "Consolas", 18, [0.55, 0.62, 0.72], ParagraphJustification.LEFT_JUSTIFY, [cx - termW / 2 + 34, cy - termH / 2 + 28]);
          hdr.name = "${safePrefix}_Terminal_Header";
          created.push(hdr.name);

          for (var i = 0; i < lines.length; i++) {
            var lt = t0 + 0.2 + (i * 0.28);
            var ly = cy - termH / 2 + 82 + (i * 44);
            var cl = makeText(lines[i], "Consolas", 21, (i === lines.length - 1) ? acc : [0.90, 0.93, 0.98], ParagraphJustification.LEFT_JUSTIFY, [cx - termW / 2 + 34, ly]);
            cl.name = "${safePrefix}_CodeLine_" + (i + 1);
            var cOp = cl.property("ADBE Transform Group").property("ADBE Opacity");
            cOp.setValueAtTime(lt, 0);
            cOp.setValueAtTime(lt + 0.22, 100);
            created.push(cl.name);
          }
        } else {
          // node_flowchart
          var nodes = ${nodesJson};
          var spacing = 310;
          var startX = cx - ((nodes.length - 1) * spacing) / 2;

          for (var n = 0; n < nodes.length; n++) {
            var nx = startX + (n * spacing);
            var nt = t0 + (n * 0.25);

            if (n < nodes.length - 1) {
              var conn = comp.layers.addShape();
              conn.name = "${safePrefix}_Flow_Connector_" + (n + 1);
              conn.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
              var cg2 = conn.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
              var csh2 = cg2.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
              var cs2 = new Shape();
              cs2.vertices = [[nx + 105, cy], [nx + spacing - 105, cy]];
              cs2.closed = false;
              csh2.property("ADBE Vector Shape").setValue(cs2);
              var cst2 = cg2.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
              cst2.property("ADBE Vector Stroke Color").setValue(acc);
              cst2.property("ADBE Vector Stroke Width").setValue(4);
              var cTrim = cg2.property("ADBE Vectors Group").addProperty("ADBE Vector Filter - Trim");
              var cEnd = cTrim.property("ADBE Vector Trim End");
              cEnd.setValueAtTime(nt + 0.12, 0);
              cEnd.setValueAtTime(nt + 0.42, 100);
              ease1D(cEnd);
              created.push(conn.name);
            }

            var box = comp.layers.addShape();
            box.name = "${safePrefix}_Node_Box_" + (n + 1);
            box.property("ADBE Transform Group").property("ADBE Position").setValue([nx, cy]);
            var bg2 = box.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
            var br2 = bg2.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
            br2.property("ADBE Vector Rect Size").setValue([210, 78]);
            br2.property("ADBE Vector Rect Roundness").setValue(14);
            var bst2 = bg2.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
            bst2.property("ADBE Vector Stroke Color").setValue(acc);
            bst2.property("ADBE Vector Stroke Width").setValue(2);
            var bfl2 = bg2.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
            bfl2.property("ADBE Vector Fill Color").setValue([0.08, 0.10, 0.14]);
            var bSca = box.property("ADBE Transform Group").property("ADBE Scale");
            bSca.setValueAtTime(nt, [82, 82]);
            bSca.setValueAtTime(nt + 0.35, [100, 100]);
            easeScale(bSca);
            created.push(box.name);

            var nLbl = makeText(nodes[n], "Arial-BoldMT", 20, [0.96, 0.97, 0.99], ParagraphJustification.CENTER_JUSTIFY, [nx, cy]);
            nLbl.name = "${safePrefix}_Node_Label_" + (n + 1);
            var nOp = nLbl.property("ADBE Transform Group").property("ADBE Opacity");
            nOp.setValueAtTime(nt, 0);
            nOp.setValueAtTime(nt + 0.25, 100);
            created.push(nLbl.name);
          }
        }
        return { compName: comp.name, componentType: "${componentType}", createdLayers: created };
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );

  // 4. ae_apply_sound_design
  server.tool(
    "ae_apply_sound_design",
    "Applies 1-call sound design presets to an audio layer in After Effects 2022: 'underwater_muffle' ('Tenggelam' Low-Pass 450Hz + Dark Reverb + Bass Boost with optional emerge sweep), 'reverb_throw' (spacious reverb tail), 'tempo_delay' (BPM-synced quarter/eighth/dotted-eighth delay), or 'voice_ducking' (85Hz High-Pass + keyframed BGM ducking).",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      layer: layerIdentifierSchema.describe("Target audio/AV layer index or name."),
      preset: z
        .enum(["underwater_muffle", "reverb_throw", "tempo_delay", "voice_ducking"])
        .describe("Audio preset to apply."),
      startTime: z.number().default(0).describe("Start time in seconds for sweep or ducking."),
      duration: z.number().positive().default(2.0).describe("Duration in seconds for emerge sweep or ducking window."),
      cutoffHz: z.number().positive().default(450).describe("For underwater_muffle: Low-Pass cutoff frequency (350-650 Hz)."),
      emergeToFull: z.boolean().default(true).describe("For underwater_muffle: if true, keyframes cutoff from cutoffHz up to 18000 Hz over duration."),
      bpm: z.number().positive().default(120).describe("For tempo_delay: song tempo in BPM."),
      subdivision: z
        .enum(["quarter", "eighth", "dotted_eighth"])
        .default("dotted_eighth")
        .describe("For tempo_delay: beat subdivision."),
      duckDb: z.number().default(-16).describe("For voice_ducking: dB level during voiceover ducking.")
    },
    async ({ compName, layer, preset, startTime, duration, cutoffHz, emergeToFull, bpm, subdivision, duckDb }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const mult = subdivision === "quarter" ? 1 : subdivision === "eighth" ? 0.5 : 0.75;
      const delayMs = Math.round((60000 / bpm) * mult);

      const script = `
        var comp = __aeFindComp(${compArg});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var fx = lyr.property("ADBE Effect Parade");
        var applied = [];

        if ("${preset}" === "underwater_muffle") {
          var hilo = fx.addProperty("ADBE Aud HiLo");
          if (hilo) {
            try { hilo.property(1).setValue(2); } catch (e) {}
            var freqProp = hilo.property(2);
            if (${emergeToFull ? "true" : "false"}) {
              freqProp.setValueAtTime(${startTime}, ${cutoffHz});
              freqProp.setValueAtTime(${startTime + duration}, 18000);
            } else {
              freqProp.setValue(${cutoffHz});
            }
            applied.push("ADBE Aud HiLo");
          }
          var bt = fx.addProperty("ADBE Aud BT");
          if (bt) {
            try { bt.property(1).setValue(5); } catch (e) {}
            try { bt.property(2).setValue(-12); } catch (e) {}
            applied.push("ADBE Aud BT");
          }
          var rev = fx.addProperty("ADBE Aud Reverb");
          if (rev) {
            try { rev.property(1).setValue(1.8); } catch (e) {}
            try { rev.property(2).setValue(0.25); } catch (e) {}
            try { rev.property(5).setValue(45); } catch (e) {}
            applied.push("ADBE Aud Reverb");
          }
        } else if ("${preset}" === "reverb_throw") {
          var rev2 = fx.addProperty("ADBE Aud Reverb");
          if (rev2) {
            try { rev2.property(1).setValue(2.6); } catch (e) {}
            try { rev2.property(5).setValueAtTime(${startTime}, 15); } catch (e) {}
            try { rev2.property(5).setValueAtTime(${startTime + duration}, 55); } catch (e) {}
            applied.push("ADBE Aud Reverb");
          }
        } else if ("${preset}" === "tempo_delay") {
          var dly = fx.addProperty("ADBE Aud Delay");
          if (dly) {
            try { dly.property(1).setValue(${delayMs}); } catch (e) {}
            try { dly.property(2).setValue(35); } catch (e) {}
            try { dly.property(3).setValue(30); } catch (e) {}
            applied.push("ADBE Aud Delay (${delayMs}ms)");
          }
        } else {
          // voice_ducking
          var hp = fx.addProperty("ADBE Aud HiLo");
          if (hp) {
            try { hp.property(1).setValue(1); } catch (e) {}
            try { hp.property(2).setValue(85); } catch (e) {}
            applied.push("ADBE Aud HiLo (85Hz High-Pass)");
          }
          var audGrp = lyr.property("ADBE Audio Group");
          if (audGrp) {
            var lvl = audGrp.property("ADBE Audio Levels");
            if (lvl) {
              var t0 = ${startTime};
              var t1 = t0 + ${duration};
              lvl.setValueAtTime(Math.max(0, t0 - 0.25), [0, 0]);
              lvl.setValueAtTime(t0, [${duckDb}, ${duckDb}]);
              lvl.setValueAtTime(t1, [${duckDb}, ${duckDb}]);
              lvl.setValueAtTime(t1 + 0.4, [0, 0]);
              applied.push("ADBE Audio Levels Ducking");
            }
          }
        }
        return { compName: comp.name, layerName: lyr.name, preset: "${preset}", applied: applied };
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );

  // 5. ae_set_matte_and_blend
  server.tool(
    "ae_set_matte_and_blend",
    "Configures layer BlendingMode (MULTIPLY, SCREEN, OVERLAY, ADD, etc.), TrackMatteType (ALPHA, ALPHA_INVERTED, LUMA, LUMA_INVERTED), adjustmentLayer, motionBlur, Posterize Time (e.g. 12fps tactile stop-motion), or converts custom polygon vertices into a native AE ShapeLayer.",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      layer: layerIdentifierSchema.optional().describe("Target layer index or name (omit if creating a new vector polygon shape)."),
      blendingMode: z
        .enum(["NORMAL", "MULTIPLY", "SCREEN", "OVERLAY", "ADD", "DARKEN", "LIGHTEN", "DIFFERENCE"])
        .optional()
        .describe("Layer blending mode."),
      trackMatteType: z
        .enum(["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"])
        .optional()
        .describe("Track matte mode (uses the layer directly above as the matte in AE 2022)."),
      adjustmentLayer: z.boolean().optional().describe("Set layer as adjustment layer."),
      motionBlur: z.boolean().optional().describe("Enable/disable motion blur on layer and comp."),
      posterizeFps: z.number().min(1).max(60).optional().describe("If set, adds ADBE Posterize Time with this frame rate."),
      svgVertices: z
        .array(z.array(z.number()).length(2))
        .optional()
        .describe("Optional array of [x, y] vertices to create a new custom vector ShapeLayer path."),
      svgClosed: z.boolean().default(true).describe("Whether svgVertices path is closed."),
      svgName: z.string().default("SVG_Vector_Shape").describe("Layer name when creating from svgVertices."),
      svgFillColor: rgbSchema.optional().describe("Optional RGB fill for svgVertices shape."),
      svgStrokeColor: rgbSchema.optional().describe("Optional RGB stroke for svgVertices shape."),
      svgStrokeWidth: z.number().default(3).describe("Stroke width when svgStrokeColor is provided.")
    },
    async ({
      compName,
      layer,
      blendingMode,
      trackMatteType,
      adjustmentLayer,
      motionBlur,
      posterizeFps,
      svgVertices,
      svgClosed,
      svgName,
      svgFillColor,
      svgStrokeColor,
      svgStrokeWidth
    }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg =
        layer === undefined ? "null" : typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const vertsJson = svgVertices ? JSON.stringify(svgVertices) : "null";
      const fillJson = svgFillColor ? JSON.stringify(svgFillColor) : "null";
      const strokeJson = svgStrokeColor ? JSON.stringify(svgStrokeColor) : "null";

      const script = `
        var comp = __aeFindComp(${compArg});
        var lyr = null;
        var verts = ${vertsJson};
        if (verts && verts.length >= 2) {
          lyr = comp.layers.addShape();
          lyr.name = "${escapeJsxString(svgName)}";
          var vg = lyr.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
          var vsh = vg.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
          var s = new Shape();
          s.vertices = verts;
          s.closed = ${svgClosed ? "true" : "false"};
          vsh.property("ADBE Vector Shape").setValue(s);
          var sc = ${strokeJson};
          if (sc) {
            var vst = vg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
            vst.property("ADBE Vector Stroke Color").setValue(sc);
            vst.property("ADBE Vector Stroke Width").setValue(${svgStrokeWidth});
          }
          var fc = ${fillJson};
          if (fc) {
            var vfl = vg.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
            vfl.property("ADBE Vector Fill Color").setValue(fc);
          }
        } else {
          lyr = __aeFindLayer(comp, ${layerArg});
        }

        if ("${blendingMode || ""}" !== "") {
          var bmMap = {
            NORMAL: BlendingMode.NORMAL,
            MULTIPLY: BlendingMode.MULTIPLY,
            SCREEN: BlendingMode.SCREEN,
            OVERLAY: BlendingMode.OVERLAY,
            ADD: BlendingMode.ADD,
            DARKEN: BlendingMode.DARKEN,
            LIGHTEN: BlendingMode.LIGHTEN,
            DIFFERENCE: BlendingMode.DIFFERENCE
          };
          if (bmMap["${blendingMode || ""}"]) lyr.blendingMode = bmMap["${blendingMode || ""}"];
        }
        if ("${trackMatteType || ""}" !== "") {
          var tmMap = {
            NO_TRACK_MATTE: TrackMatteType.NO_TRACK_MATTE,
            ALPHA: TrackMatteType.ALPHA,
            ALPHA_INVERTED: TrackMatteType.ALPHA_INVERTED,
            LUMA: TrackMatteType.LUMA,
            LUMA_INVERTED: TrackMatteType.LUMA_INVERTED
          };
          if (tmMap["${trackMatteType || ""}"]) lyr.trackMatteType = tmMap["${trackMatteType || ""}"];
        }
        ${adjustmentLayer !== undefined ? `lyr.adjustmentLayer = ${adjustmentLayer};` : ""}
        ${
          motionBlur !== undefined
            ? `lyr.motionBlur = ${motionBlur}; if (${motionBlur}) comp.motionBlur = true;`
            : ""
        }
        ${
          posterizeFps !== undefined
            ? `var pt = lyr.property("ADBE Effect Parade").addProperty("ADBE Posterize Time"); if (pt) pt.property(1).setValue(${posterizeFps});`
            : ""
        }
        return __aeSerializeLayer(lyr);
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );

  // 6. ae_audit_composition_qa
  server.tool(
    "ae_audit_composition_qa",
    "Audits an After Effects composition for professional motion design QA: detects stretched/non-uniform text scale (scale[0] !== scale[1]), text parented to non-uniformly scaled layers, accidental text strokes (applyStroke === true), Title-Safe Margin overflows, overlapping visible text layers, and missing footage.",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      sampleTime: z.number().optional().describe("Timestamp in seconds to evaluate bounding boxes (defaults to comp midpoint)."),
      autoFixTextScaleAndStroke: z
        .boolean()
        .default(false)
        .describe("If true, automatically fixes non-uniform text scale to [s, s] and disables accidental applyStroke on TextLayers.")
    },
    async ({ compName, sampleTime, autoFixTextScaleAndStroke }) => {
      const compArg = compName ? `"${escapeJsxString(compName)}"` : "null";
      const timeArg = sampleTime !== undefined ? sampleTime : "null";

      const script = `
        var comp = __aeFindComp(${compArg});
        var t = (${timeArg} !== null) ? ${timeArg} : (comp.duration * 0.5);
        var w = comp.width;
        var h = comp.height;
        var isVertical = (h > w);
        var marginX = isVertical ? 90 : Math.round(w * 0.05);
        var marginY = isVertical ? 150 : Math.round(h * 0.05);

        var issues = [];
        var fixes = [];
        var textBoxes = [];

        for (var i = 1; i <= comp.numLayers; i++) {
          var lyr = comp.layer(i);
          if (!lyr.enabled) continue;

          try {
            if (lyr.source && lyr.source.footageMissing) {
              issues.push({ layerIndex: i, layerName: lyr.name, type: "MISSING_FOOTAGE", detail: "Source footage is missing." });
            }
          } catch (e) {}

          if (lyr instanceof TextLayer) {
            var scaProp = lyr.property("ADBE Transform Group").property("ADBE Scale");
            var sv = scaProp.valueAtTime(t, false);
            if (Math.abs(sv[0] - sv[1]) > 0.05) {
              issues.push({
                layerIndex: i,
                layerName: lyr.name,
                type: "NON_UNIFORM_TEXT_SCALE",
                detail: "Text scale is [" + Math.round(sv[0]) + ", " + Math.round(sv[1]) + "] (must be 1:1 uniform)."
              });
              if (${autoFixTextScaleAndStroke ? "true" : "false"} && scaProp.numKeys === 0) {
                scaProp.setValue([sv[0], sv[0]]);
                fixes.push("Normalized scale on " + lyr.name + " to [" + Math.round(sv[0]) + ", " + Math.round(sv[0]) + "]");
              }
            }

            var p = lyr.parent;
            while (p) {
              var psv = p.property("ADBE Transform Group").property("ADBE Scale").valueAtTime(t, false);
              if (Math.abs(psv[0] - psv[1]) > 0.05) {
                issues.push({
                  layerIndex: i,
                  layerName: lyr.name,
                  type: "NON_UNIFORM_PARENT_SCALE",
                  detail: "Parent '" + p.name + "' has non-uniform scale [" + Math.round(psv[0]) + ", " + Math.round(psv[1]) + "], stretching child text."
                });
              }
              p = p.parent;
            }

            var tp = lyr.property("ADBE Text Properties").property("ADBE Text Document");
            var td = tp.valueAtTime(t, false);
            if (td.applyStroke) {
              issues.push({
                layerIndex: i,
                layerName: lyr.name,
                type: "TEXT_STROKE_ENABLED",
                detail: "TextLayer has applyStroke = true."
              });
              if (${autoFixTextScaleAndStroke ? "true" : "false"} && tp.numKeys === 0) {
                td.applyStroke = false;
                td.applyFill = true;
                tp.setValue(td);
                fixes.push("Disabled applyStroke on " + lyr.name);
              }
            }

            var op = lyr.property("ADBE Transform Group").property("ADBE Opacity").valueAtTime(t, false);
            if (t >= lyr.inPoint && t < lyr.outPoint && op > 5 && !lyr.threeDLayer && !lyr.parent) {
              var sr = lyr.sourceRectAtTime(t, false);
              var pos = lyr.property("ADBE Transform Group").property("ADBE Position").valueAtTime(t, false);
              var anc = lyr.property("ADBE Transform Group").property("ADBE Anchor Point").valueAtTime(t, false);
              var sx = sv[0] / 100.0;
              var sy = sv[1] / 100.0;
              var left = pos[0] + (sr.left - anc[0]) * sx;
              var top = pos[1] + (sr.top - anc[1]) * sy;
              var right = left + sr.width * sx;
              var bottom = top + sr.height * sy;

              if (left < marginX || right > (w - marginX) || top < marginY || bottom > (h - marginY)) {
                issues.push({
                  layerIndex: i,
                  layerName: lyr.name,
                  type: "SAFE_MARGIN_OVERFLOW",
                  detail: "Bounds [" + Math.round(left) + "," + Math.round(top) + " -> " + Math.round(right) + "," + Math.round(bottom) + "] exceed safe margins (" + marginX + "px/" + marginY + "px)."
                });
              }
              textBoxes.push({ index: i, name: lyr.name, left: left, top: top, right: right, bottom: bottom });
            }
          }
        }

        for (var a = 0; a < textBoxes.length; a++) {
          for (var b = a + 1; b < textBoxes.length; b++) {
            var A = textBoxes[a];
            var B = textBoxes[b];
            var overlapX = Math.max(0, Math.min(A.right, B.right) - Math.max(A.left, B.left));
            var overlapY = Math.max(0, Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top));
            if (overlapX > 6 && overlapY > 6) {
              issues.push({
                layerIndex: A.index,
                layerName: A.name + " <-> " + B.name,
                type: "TEXT_OVERLAP",
                detail: "Text bounding boxes overlap by " + Math.round(overlapX) + "x" + Math.round(overlapY) + "px at t=" + t.toFixed(2) + "s."
              });
            }
          }
        }

        return {
          compName: comp.name,
          sampleTime: t,
          passed: issues.length === 0,
          issueCount: issues.length,
          issues: issues,
          autoFixesApplied: fixes
        };
      `;
      const result = await runExtendScript(script);
      return jsonResult(result);
    }
  );
}
