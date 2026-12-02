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

export function registerLayerTools(server) {
  server.tool(
    "ae_add_layer",
    "Add a new layer (solid, text, null, shape, adjustment, camera, light, or project item) to a composition.",
    {
      compName: z.string().optional().describe("Target composition name (defaults to active comp)."),
      type: z
        .enum(["solid", "text", "null", "shape", "adjustment", "camera", "light", "item"])
        .describe("Type of layer to add."),
      name: z.string().optional().describe("Layer name."),
      text: z.string().optional().describe("Initial text content (for type='text')."),
      color: z
        .array(z.number().min(0).max(1))
        .length(3)
        .optional()
        .default([1, 1, 1])
        .describe("RGB color in [0, 1] for solid or shape fill."),
      width: z.number().positive().optional().describe("Width in px (for solid, defaults to comp width)."),
      height: z.number().positive().optional().describe("Height in px (for solid, defaults to comp height)."),
      duration: z.number().positive().optional().describe("Duration in seconds (defaults to comp duration)."),
      shapeType: z
        .enum(["rectangle", "ellipse"])
        .optional()
        .default("rectangle")
        .describe("Optional primitive shape to add when type='shape'."),
      shapeSize: z
        .array(z.number().positive())
        .length(2)
        .optional()
        .default([200, 200])
        .describe("Size [width, height] for primitive shape."),
      itemName: z
        .string()
        .optional()
        .describe("Project item name to add when type='item' (e.g. footage or precomp).")
    },
    async ({ compName, type, name, text, color, width, height, duration, shapeType, shapeSize, itemName }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safeName = name ? escapeJsxString(name) : "";
      const safeText = escapeJsxString(text || "Text Layer");
      const safeItem = itemName ? escapeJsxString(itemName) : "";

      let creationCode = "";
      switch (type) {
        case "solid":
          creationCode = `
            var w = ${width ?? "comp.width"};
            var h = ${height ?? "comp.height"};
            var d = ${duration ?? "comp.duration"};
            var layer = comp.layers.addSolid([${color[0]}, ${color[1]}, ${color[2]}], "${safeName || "Solid"}", w, h, comp.pixelAspect, d);
          `;
          break;
        case "text":
          creationCode = `
            var layer = comp.layers.addText("${safeText}");
            ${safeName ? `layer.name = "${safeName}";` : ""}
          `;
          break;
        case "null":
          creationCode = `
            var layer = comp.layers.addNull(${duration ?? "comp.duration"});
            ${safeName ? `layer.name = "${safeName}";` : ""}
          `;
          break;
        case "adjustment":
          creationCode = `
            var layer = comp.layers.addSolid([1, 1, 1], "${safeName || "Adjustment Layer"}", comp.width, comp.height, comp.pixelAspect, ${duration ?? "comp.duration"});
            layer.adjustmentLayer = true;
          `;
          break;
        case "camera":
          creationCode = `
            var layer = comp.layers.addCamera("${safeName || "Camera"}", [comp.width / 2, comp.height / 2]);
          `;
          break;
        case "light":
          creationCode = `
            var layer = comp.layers.addLight("${safeName || "Light"}", [comp.width / 2, comp.height / 2]);
          `;
          break;
        case "shape": {
          const matchName =
            shapeType === "ellipse" ? "ADBE Vector Shape - Ellipse" : "ADBE Vector Shape - Rect";
          creationCode = `
            var layer = comp.layers.addShape();
            ${safeName ? `layer.name = "${safeName}";` : ""}
            var contents = layer.property("ADBE Root Vectors Group");
            var grp = contents.addProperty("ADBE Vector Group");
            grp.name = "Shape 1";
            var grpVectors = grp.property("ADBE Vectors Group");
            var shapeProp = grpVectors.addProperty("${matchName}");
            shapeProp.property("ADBE Vector ${shapeType === "ellipse" ? "Ellipse" : "Rect"} Size").setValue([${shapeSize[0]}, ${shapeSize[1]}]);
            var fillProp = grpVectors.addProperty("ADBE Vector Graphic - Fill");
            fillProp.property("ADBE Vector Fill Color").setValue([${color[0]}, ${color[1]}, ${color[2]}, 1]);
          `;
          break;
        }
        case "item":
          creationCode = `
            if (!"${safeItem}") throw new Error("itemName is required when type='item'.");
            var foundItem = null;
            for (var i = 1; i <= app.project.numItems; i++) {
              if (app.project.item(i).name === "${safeItem}") {
                foundItem = app.project.item(i);
                break;
              }
            }
            if (!foundItem) throw new Error("Project item not found: ${safeItem}");
            var layer = comp.layers.add(foundItem);
            ${safeName ? `layer.name = "${safeName}";` : ""}
          `;
          break;
      }

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        ${creationCode}
        return __aeSerializeLayer(layer);
        `,
        { undoGroupName: `MCP: Add ${type} Layer` }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_modify_layer",
    "Modify properties of an existing layer (name, timing, flags, parent, 3D toggle, and transform values).",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      name: z.string().optional().describe("New layer name."),
      inPoint: z.number().optional().describe("In point in seconds."),
      outPoint: z.number().optional().describe("Out point in seconds."),
      startTime: z.number().optional().describe("Start time in seconds."),
      enabled: z.boolean().optional().describe("Layer visibility (eyeball)."),
      solo: z.boolean().optional().describe("Solo flag."),
      shy: z.boolean().optional().describe("Shy flag."),
      locked: z.boolean().optional().describe("Lock flag."),
      threeDLayer: z.boolean().optional().describe("Enable or disable 3D layer."),
      parentIndex: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe("1-based index of parent layer, or 0 to clear parent."),
      position: z.array(z.number()).min(2).max(3).optional().describe("Position [x, y] or [x, y, z]."),
      scale: z.array(z.number()).min(2).max(3).optional().describe("Scale [x, y] or [x, y, z] in percent."),
      rotation: z.number().optional().describe("2D Rotation (or Z Rotation) in degrees."),
      opacity: z.number().min(0).max(100).optional().describe("Opacity (0-100)."),
      anchorPoint: z.array(z.number()).min(2).max(3).optional().describe("Anchor point [x, y] or [x, y, z].")
    },
    async (args) => {
      const safeComp = args.compName ? `"${escapeJsxString(args.compName)}"` : "null";
      const layerArg =
        typeof args.layer === "number" ? args.layer : `"${escapeJsxString(args.layer)}"`;

      const updates = [];
      if (args.locked !== undefined && args.locked === false) {
        updates.push(`layer.locked = false;`);
      }
      if (args.name !== undefined) updates.push(`layer.name = "${escapeJsxString(args.name)}";`);
      if (args.inPoint !== undefined) updates.push(`layer.inPoint = ${args.inPoint};`);
      if (args.outPoint !== undefined) updates.push(`layer.outPoint = ${args.outPoint};`);
      if (args.startTime !== undefined) updates.push(`layer.startTime = ${args.startTime};`);
      if (args.enabled !== undefined) updates.push(`layer.enabled = ${args.enabled};`);
      if (args.solo !== undefined) updates.push(`layer.solo = ${args.solo};`);
      if (args.shy !== undefined) updates.push(`layer.shy = ${args.shy};`);
      if (args.threeDLayer !== undefined) updates.push(`layer.threeDLayer = ${args.threeDLayer};`);
      if (args.parentIndex !== undefined) {
        updates.push(
          args.parentIndex === 0
            ? `layer.parent = null;`
            : `layer.parent = comp.layer(${args.parentIndex});`
        );
      }
      if (args.position !== undefined) {
        updates.push(
          `layer.property("ADBE Transform Group").property("ADBE Position").setValue([${args.position.join(", ")}]);`
        );
      }
      if (args.scale !== undefined) {
        updates.push(
          `layer.property("ADBE Transform Group").property("ADBE Scale").setValue([${args.scale.join(", ")}]);`
        );
      }
      if (args.rotation !== undefined) {
        updates.push(
          `layer.property("ADBE Transform Group").property("ADBE Rotate Z").setValue(${args.rotation});`
        );
      }
      if (args.opacity !== undefined) {
        updates.push(
          `layer.property("ADBE Transform Group").property("ADBE Opacity").setValue(${args.opacity});`
        );
      }
      if (args.anchorPoint !== undefined) {
        updates.push(
          `layer.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([${args.anchorPoint.join(", ")}]);`
        );
      }
      if (args.locked !== undefined && args.locked === true) {
        updates.push(`layer.locked = true;`);
      }

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var layer = __aeFindLayer(comp, ${layerArg});
        ${updates.join("\n        ")}
        return __aeSerializeLayer(layer);
        `,
        { undoGroupName: "MCP: Modify Layer" }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_delete_layer",
    "Delete a layer from a composition by index or name.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema
    },
    async ({ compName, layer }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;
      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        var removedName = lyr.name;
        var removedIndex = lyr.index;
        lyr.remove();
        return { deleted: true, name: removedName, index: removedIndex };
        `,
        { undoGroupName: "MCP: Delete Layer" }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_set_text_style",
    "Update text content and typography styling on a TextLayer.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      layer: layerIdentifierSchema,
      text: z.string().optional().describe("New text string."),
      font: z.string().optional().describe("PostScript font name (e.g. 'ArialMT', 'Helvetica-Bold')."),
      fontSize: z.number().positive().optional().describe("Font size in pixels."),
      fillColor: z.array(z.number().min(0).max(1)).length(3).optional().describe("Fill RGB [0..1]."),
      strokeColor: z.array(z.number().min(0).max(1)).length(3).optional().describe("Stroke RGB [0..1]."),
      strokeWidth: z.number().min(0).optional().describe("Stroke width in pixels."),
      justification: z
        .enum(["left", "center", "right"])
        .optional()
        .describe("Paragraph justification.")
    },
    async ({ compName, layer, text, font, fontSize, fillColor, strokeColor, strokeWidth, justification }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const layerArg = typeof layer === "number" ? layer : `"${escapeJsxString(layer)}"`;

      const justMap = {
        left: "ParagraphJustification.LEFT_JUSTIFY",
        center: "ParagraphJustification.CENTER_JUSTIFY",
        right: "ParagraphJustification.RIGHT_JUSTIFY"
      };

      const lines = [];
      if (text !== undefined) lines.push(`doc.text = "${escapeJsxString(text)}";`);
      if (font !== undefined) lines.push(`doc.font = "${escapeJsxString(font)}";`);
      if (fontSize !== undefined) lines.push(`doc.fontSize = ${fontSize};`);
      if (fillColor !== undefined) {
        lines.push(`doc.applyFill = true; doc.fillColor = [${fillColor.join(", ")}];`);
      }
      if (strokeColor !== undefined) {
        lines.push(`doc.applyStroke = true; doc.strokeColor = [${strokeColor.join(", ")}];`);
      }
      if (strokeWidth !== undefined) lines.push(`doc.strokeWidth = ${strokeWidth};`);
      if (justification !== undefined) lines.push(`doc.justification = ${justMap[justification]};`);

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var lyr = __aeFindLayer(comp, ${layerArg});
        if (!(lyr instanceof TextLayer)) {
          throw new Error("Layer '" + lyr.name + "' is not a TextLayer.");
        }
        var textProp = lyr.property("ADBE Text Properties").property("ADBE Text Document");
        var doc = textProp.value;
        ${lines.join("\n        ")}
        textProp.setValue(doc);
        return {
          layer: lyr.name,
          text: doc.text,
          font: doc.font,
          fontSize: doc.fontSize
        };
        `,
        { undoGroupName: "MCP: Set Text Style" }
      );
      return jsonResult(data);
    }
  );
}
