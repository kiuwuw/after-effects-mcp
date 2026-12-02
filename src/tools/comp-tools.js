import { z } from "zod";
import { runExtendScript } from "../ae-runner.js";
import { escapeJsxString } from "../jsx-helpers.js";

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
  };
}

export function registerCompTools(server) {
  server.tool(
    "ae_list_compositions",
    "List all compositions in the current After Effects project.",
    {},
    async () => {
      const data = await runExtendScript(`
        if (!app.project) throw new Error("No project open.");
        var comps = [];
        for (var i = 1; i <= app.project.numItems; i++) {
          var item = app.project.item(i);
          if (item instanceof CompItem) {
            comps.push(__aeSerializeComp(item, false));
          }
        }
        return { count: comps.length, compositions: comps };
      `);
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_create_composition",
    "Create a new composition in the current After Effects project and open it in the viewer.",
    {
      name: z.string().min(1).describe("Name of the new composition."),
      width: z.number().int().min(4).max(30000).optional().default(1920).describe("Width in pixels."),
      height: z.number().int().min(4).max(30000).optional().default(1080).describe("Height in pixels."),
      pixelAspect: z.number().positive().optional().default(1.0).describe("Pixel aspect ratio."),
      duration: z.number().positive().optional().default(10).describe("Duration in seconds."),
      frameRate: z.number().positive().optional().default(30).describe("Frame rate (fps)."),
      backgroundColor: z
        .array(z.number().min(0).max(1))
        .length(3)
        .optional()
        .describe("Optional RGB background color with values in [0, 1], e.g. [0, 0, 0].")
    },
    async ({ name, width, height, pixelAspect, duration, frameRate, backgroundColor }) => {
      const safeName = escapeJsxString(name);
      const bgLine = backgroundColor
        ? `comp.bgColor = [${backgroundColor[0]}, ${backgroundColor[1]}, ${backgroundColor[2]}];`
        : "";
      const data = await runExtendScript(
        `
        var comp = app.project.items.addComp(
          "${safeName}",
          ${width},
          ${height},
          ${pixelAspect},
          ${duration},
          ${frameRate}
        );
        ${bgLine}
        comp.openInViewer();
        return __aeSerializeComp(comp, false);
        `,
        { undoGroupName: `MCP: Create Comp (${name})` }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_get_comp_details",
    "Get detailed metadata and layer list for a composition (or the active composition if compName is omitted).",
    {
      compName: z
        .string()
        .optional()
        .describe("Name of the composition. Omit to use the currently active composition.")
    },
    async ({ compName }) => {
      const safeComp = compName ? escapeJsxString(compName) : "";
      const data = await runExtendScript(`
        var comp = __aeFindComp(${compName ? `"${safeComp}"` : "null"});
        return __aeSerializeComp(comp, true);
      `);
      return jsonResult(data);
    }
  );
}
