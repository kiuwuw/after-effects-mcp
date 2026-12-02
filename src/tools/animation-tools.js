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

export function registerAnimationTools(server) {
  server.tool(
    "ae_set_keyframe",
    "Set a keyframe on a layer property at a given time, with optional easing.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      propertyPath: z
        .string()
        .describe(
          "Dot-separated property path, e.g. 'Transform.Position', 'Transform.Scale', 'Transform.Opacity', 'Transform.Rotation', or 'Effects.Gaussian Blur.Blurriness'."
        ),
      time: z.number().min(0).describe("Time in seconds."),
      value: z
        .union([z.number(), z.array(z.number())])
        .describe("Keyframe value (number or array of numbers matching property dimensions)."),
      easing: z
        .enum(["linear", "easeIn", "easeOut", "easeInOut"])
        .optional()
        .default("linear")
        .describe("Keyframe interpolation easing.")
    },
    async ({ compName, layer, propertyPath, time, value, easing }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const safeProp = escapeJsxString(propertyPath);
      const valueJsx = Array.isArray(value) ? `[${value.join(", ")}]` : String(value);

      let easingCode = "";
      if (easing !== "linear") {
        const inType =
          easing === "easeIn" || easing === "easeInOut"
            ? "KeyframeInterpolationType.BEZIER"
            : "KeyframeInterpolationType.LINEAR";
        const outType =
          easing === "easeOut" || easing === "easeInOut"
            ? "KeyframeInterpolationType.BEZIER"
            : "KeyframeInterpolationType.LINEAR";
        easingCode = `
          var keyIdx = prop.nearestKeyIndex(${time});
          prop.setInterpolationTypeAtKey(keyIdx, ${inType}, ${outType});
          var ease = new KeyframeEase(0, 33.33);
          var dims = 1;
          var curVal = prop.keyValue(keyIdx);
          if (curVal instanceof Array && prop.propertyValueType !== PropertyValueType.TwoD_SPATIAL && prop.propertyValueType !== PropertyValueType.ThreeD_SPATIAL) {
            dims = curVal.length;
          }
          var inEases = [];
          var outEases = [];
          for (var d = 0; d < dims; d++) {
            inEases.push(ease);
            outEases.push(ease);
          }
          prop.setTemporalEaseAtKey(keyIdx, inEases, outEases);
        `;
      }

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var prop = __aeResolveProperty(lyr, "${safeProp}");
        prop.setValueAtTime(${time}, ${valueJsx});
        ${easingCode}
        return {
          layer: lyr.name,
          property: prop.name,
          time: ${time},
          numKeys: prop.numKeys,
          easing: "${easing}"
        };
        `,
        { undoGroupName: "MCP: Set Keyframe" }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_set_expression",
    "Set or clear an ExtendScript expression on a layer property.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      propertyPath: z
        .string()
        .describe("Dot-separated property path, e.g. 'Transform.Position', 'Transform.Rotation'."),
      expression: z
        .string()
        .describe("Expression code (e.g. 'wiggle(2, 30)'). Pass empty string '' to remove expression.")
    },
    async ({ compName, layer, propertyPath, expression }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const safeProp = escapeJsxString(propertyPath);
      const safeExpr = escapeJsxString(expression);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var prop = __aeResolveProperty(lyr, "${safeProp}");
        if (!prop.canSetExpression) {
          throw new Error("Property '" + prop.name + "' does not support expressions.");
        }
        prop.expression = "${safeExpr}";
        prop.expressionEnabled = ${expression.length > 0};
        return {
          layer: lyr.name,
          property: prop.name,
          expressionEnabled: prop.expressionEnabled,
          expressionError: prop.expressionError || null
        };
        `,
        { undoGroupName: "MCP: Set Expression" }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_add_effect",
    "Add an effect (by matchName or display name, e.g. 'ADBE Gaussian Blur 2', 'Gaussian Blur', 'Drop Shadow') to a layer.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      effectName: z.string().min(1).describe("After Effects effect matchName or display name."),
      properties: z
        .record(z.union([z.number(), z.array(z.number()), z.boolean()]))
        .optional()
        .describe("Optional map of effect property names to values, e.g. { 'Blurriness': 25 }.")
    },
    async ({ compName, layer, effectName, properties }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const safeEffect = escapeJsxString(effectName);

      const propLines = properties
        ? Object.entries(properties).map(([k, v]) => {
            const safeKey = escapeJsxString(k);
            const valJsx = Array.isArray(v) ? `[${v.join(", ")}]` : String(v);
            return `
              var p = fx.property("${safeKey}");
              if (!p) throw new Error("Effect property not found: ${safeKey}");
              p.setValue(${valJsx});
            `;
          })
        : [];

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var parade = lyr.property("ADBE Effect Parade");
        if (!parade) throw new Error("Layer does not support effects.");
        if (!parade.canAddProperty("${safeEffect}")) {
          throw new Error("Cannot add effect '${safeEffect}' to layer '" + lyr.name + "'.");
        }
        var fx = parade.addProperty("${safeEffect}");
        ${propLines.join("\n        ")}
        return {
          layer: lyr.name,
          effect: {
            name: fx.name,
            matchName: fx.matchName,
            propertyIndex: fx.propertyIndex
          }
        };
        `,
        { undoGroupName: `MCP: Add Effect (${effectName})` }
      );
      return jsonResult(data);
    }
  );
}
