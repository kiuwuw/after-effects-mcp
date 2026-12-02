import { z } from "zod";
import { isAfterEffectsRunning, runExtendScript } from "../ae-runner.js";
import { escapeJsxString } from "../jsx-helpers.js";

function jsonResult(data) {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
  };
}

export function registerProjectTools(server) {
  server.tool(
    "ae_get_status",
    "Check whether Adobe After Effects 2022 is running and get current project & active composition info.",
    {
      launchIfClosed: z
        .boolean()
        .optional()
        .default(false)
        .describe("If true, launch After Effects 2022 when not running. Defaults to false.")
    },
    async ({ launchIfClosed }) => {
      const running = await isAfterEffectsRunning();
      if (!running && !launchIfClosed) {
        return jsonResult({
          running: false,
          message: "Adobe After Effects 2022 is not currently running."
        });
      }

      const data = await runExtendScript(
        `
        var proj = app.project;
        var active = proj && proj.activeItem ? proj.activeItem : null;
        return {
          running: true,
          appName: app.appName,
          version: app.version,
          buildName: app.buildName,
          projectFile: proj && proj.file ? proj.file.fsName : null,
          numItems: proj ? proj.numItems : 0,
          activeItem: active ? {
            name: active.name,
            type: active instanceof CompItem ? "CompItem" : (active instanceof FolderItem ? "FolderItem" : "FootageItem"),
            id: active.id
          } : null
        };
        `,
        { launchIfClosed }
      );

      return jsonResult(data);
    }
  );

  server.tool(
    "ae_new_project",
    "Create a new empty Adobe After Effects project (closes any unsaved project).",
    {},
    async () => {
      const data = await runExtendScript(
        `
        app.newProject();
        return { created: true, numItems: app.project.numItems };
        `
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_open_project",
    "Open an existing After Effects (.aep) project file.",
    {
      filePath: z.string().describe("Absolute Windows path to the .aep project file.")
    },
    async ({ filePath }) => {
      const safePath = escapeJsxString(filePath.replace(/\\/g, "/"));
      const data = await runExtendScript(
        `
        var f = new File("${safePath}");
        if (!f.exists) {
          throw new Error("Project file does not exist: ${safePath}");
        }
        var proj = app.open(f);
        return {
          opened: true,
          file: proj.file ? proj.file.fsName : "${safePath}",
          numItems: proj.numItems
        };
        `
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_save_project",
    "Save the current After Effects project, optionally to a new path (Save As).",
    {
      filePath: z
        .string()
        .optional()
        .describe("Optional absolute path to save as a new .aep file. Omit to save in place.")
    },
    async ({ filePath }) => {
      const safePath = filePath ? escapeJsxString(filePath.replace(/\\/g, "/")) : "";
      const data = await runExtendScript(
        filePath
          ? `
            var f = new File("${safePath}");
            app.project.save(f);
            return { saved: true, file: app.project.file ? app.project.file.fsName : "${safePath}" };
          `
          : `
            if (!app.project.file) {
              throw new Error("Project has never been saved. Provide filePath to save as a new .aep file.");
            }
            app.project.save();
            return { saved: true, file: app.project.file.fsName };
          `
      );
      return jsonResult(data);
    }
  );

  server.tool(
    "ae_import_file",
    "Import a media file (video, image, audio, or .aep) into the current After Effects project.",
    {
      filePath: z.string().describe("Absolute path to the file to import."),
      sequence: z
        .boolean()
        .optional()
        .default(false)
        .describe("Import as an image sequence."),
      compName: z
        .string()
        .optional()
        .describe("Optional composition name to add the imported footage into as a layer.")
    },
    async ({ filePath, sequence, compName }) => {
      const safePath = escapeJsxString(filePath.replace(/\\/g, "/"));
      const safeComp = compName ? escapeJsxString(compName) : "";
      const data = await runExtendScript(
        `
        var f = new File("${safePath}");
        if (!f.exists) {
          throw new Error("File not found: ${safePath}");
        }
        var opts = new ImportOptions(f);
        opts.sequence = ${Boolean(sequence)};
        var item = app.project.importFile(opts);
        var addedLayer = null;
        ${
          compName
            ? `
            var comp = __aeFindComp("${safeComp}");
            var layer = comp.layers.add(item);
            addedLayer = __aeSerializeLayer(layer);
          `
            : ""
        }
        return {
          imported: true,
          item: {
            id: item.id,
            name: item.name,
            width: item.width || null,
            height: item.height || null,
            duration: item.duration || null
          },
          addedLayer: addedLayer
        };
        `,
        { undoGroupName: "MCP: Import File" }
      );
      return jsonResult(data);
    }
  );
}
