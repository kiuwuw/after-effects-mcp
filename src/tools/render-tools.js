import { z } from "zod";
import { runAeRender, runExtendScript } from "../ae-runner.js";
import { escapeJsxString } from "../jsx-helpers.js";

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
  };
}

export function registerRenderTools(server) {
  server.tool(
    "ae_add_to_render_queue",
    "Add a composition to the After Effects Render Queue and optionally start rendering.",
    {
      compName: z.string().optional().describe("Composition name (defaults to active comp)."),
      outputPath: z.string().describe("Absolute output file path (e.g. D:/renders/out.mov)."),
      renderSettingsTemplate: z
        .string()
        .optional()
        .describe("Optional Render Settings template name (e.g. 'Best Settings')."),
      outputModuleTemplate: z
        .string()
        .optional()
        .describe("Optional Output Module template name (e.g. 'Lossless', 'H.264')."),
      startRender: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, immediately start app.project.renderQueue.render().")
    },
    async ({ compName, outputPath, renderSettingsTemplate, outputModuleTemplate, startRender }) => {
      const safeComp = compName ? `"${escapeJsxString(compName)}"` : "null";
      const safeOut = escapeJsxString(outputPath.replace(/\\/g, "/"));
      const rsLine = renderSettingsTemplate
        ? `rqItem.applyTemplate("${escapeJsxString(renderSettingsTemplate)}");`
        : "";
      const omLine = outputModuleTemplate
        ? `rqItem.outputModule(1).applyTemplate("${escapeJsxString(outputModuleTemplate)}");`
        : "";

      const data = await runExtendScript(
        `
        var comp = __aeFindComp(${safeComp});
        var rqItem = app.project.renderQueue.items.add(comp);
        ${rsLine}
        ${omLine}
        rqItem.outputModule(1).file = new File("${safeOut}");
        if (${Boolean(startRender)}) {
          app.project.renderQueue.render();
        }
        return {
          comp: comp.name,
          outputPath: rqItem.outputModule(1).file.fsName,
          status: String(rqItem.status),
          started: ${Boolean(startRender)}
        };
        `,
        {
          undoGroupName: "MCP: Add to Render Queue",
          timeoutMs: startRender ? 600000 : 30000
        }
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_render_comp",
    "Render a composition headlessly using aerender.exe (for saved .aep projects).",
    {
      projectPath: z.string().describe("Absolute path to the saved .aep project file."),
      compName: z.string().describe("Exact name of the composition to render."),
      outputPath: z.string().describe("Absolute output file path."),
      renderSettings: z.string().optional().describe("Optional Render Settings template name."),
      outputModule: z.string().optional().describe("Optional Output Module template name."),
      startFrame: z.number().int().min(0).optional().describe("Optional start frame."),
      endFrame: z.number().int().min(0).optional().describe("Optional end frame.")
    },
    async (args) => {
      const data = await runAeRender(args);
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_run_extendscript",
    "Execute arbitrary ExtendScript (ES3) code inside Adobe After Effects 2022 and return its result as JSON.",
    {
      script: z
        .string()
        .min(1)
        .describe(
          "ExtendScript body to execute. Use `return ...;` to return a JSON-serializable value."
        ),
      undoGroupName: z
        .string()
        .optional()
        .describe("Optional undo group name to wrap the script execution."),
      timeoutMs: z
        .number()
        .int()
        .min(1000)
        .max(300000)
        .optional()
        .default(30000)
        .describe("Execution timeout in milliseconds.")
    },
    async ({ script, undoGroupName, timeoutMs }) => {
      const data = await runExtendScript(script, { undoGroupName, timeoutMs });
      return jsonResult(data);
    }
  );
}
