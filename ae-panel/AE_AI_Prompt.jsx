/*
 * AE AI Prompt — Dockable ScriptUI Panel for Adobe After Effects 2022
 * Connects to the local Node.js Gemini Bridge (http://127.0.0.1:3456)
 *
 * Install into:
 *   C:\Program Files\Adobe\Adobe After Effects 2022\Support Files\Scripts\ScriptUI Panels\
 * Or run directly via File > Scripts > Run Script File...
 */
(function (thisObj) {
  var SETTINGS_SECTION = "AE_AI_Prompt";

  // --- ES3 JSON Polyfill ---
  if (typeof JSON === "undefined") {
    var JSON = {};
  }
  if (typeof JSON.stringify !== "function") {
    JSON.stringify = (function () {
      var escapable = /[\\\"\x00-\x1f\x7f-\x9f]/g;
      var meta = { "\b": "\\b", "\t": "\\t", "\n": "\\n", "\f": "\\f", "\r": "\\r", "\"": "\\\"", "\\": "\\\\" };
      function quote(s) {
        escapable.lastIndex = 0;
        return escapable.test(s)
          ? "\"" + s.replace(escapable, function (a) {
              var c = meta[a];
              return typeof c === "string" ? c : "\\u" + ("0000" + a.charCodeAt(0).toString(16)).slice(-4);
            }) + "\""
          : "\"" + s + "\"";
      }
      function str(key, holder) {
        var i, k, v, partial, value = holder[key];
        switch (typeof value) {
          case "string": return quote(value);
          case "number": return isFinite(value) ? String(value) : "null";
          case "boolean":
          case "null": return String(value);
          case "object":
            if (!value) return "null";
            partial = [];
            if (Object.prototype.toString.apply(value) === "[object Array]") {
              for (i = 0; i < value.length; i += 1) {
                partial[i] = str(i, value) || "null";
              }
              return "[" + partial.join(",") + "]";
            }
            for (k in value) {
              if (Object.prototype.hasOwnProperty.call(value, k)) {
                v = str(k, value);
                if (v) partial.push(quote(k) + ":" + v);
              }
            }
            return "{" + partial.join(",") + "}";
        }
        return undefined;
      }
      return function (value) { return str("", { "": value }); };
    })();
  }
  if (typeof JSON.parse !== "function") {
    JSON.parse = function (text) {
      return eval("(" + text + ")");
    };
  }

  // --- HTTP over ExtendScript Socket (127.0.0.1) ---
  function utf8ByteLength(str) {
    return unescape(encodeURIComponent(str)).length;
  }

  function httpRequest(host, port, method, path, bodyObj) {
    var sock = new Socket();
    sock.encoding = "UTF-8";
    sock.timeout = 60;
    if (!sock.open(host + ":" + port, "UTF-8")) {
      throw new Error("Cannot connect to bridge at " + host + ":" + port + ". Make sure start-bridge.bat is running.");
    }

    var bodyStr = bodyObj ? JSON.stringify(bodyObj) : "";
    var req = method + " " + path + " HTTP/1.1\r\n" +
      "Host: " + host + ":" + port + "\r\n" +
      "Connection: close\r\n";
    if (bodyObj) {
      req += "Content-Type: application/json; charset=utf-8\r\n" +
        "Content-Length: " + utf8ByteLength(bodyStr) + "\r\n";
    }
    req += "\r\n";
    if (bodyObj) {
      req += bodyStr;
    }

    sock.write(req);

    var response = "";
    while (!sock.eof) {
      var chunk = sock.read(4096);
      if (chunk) {
        response += chunk;
      } else {
        break;
      }
    }
    sock.close();

    var sepIdx = response.indexOf("\r\n\r\n");
    if (sepIdx === -1) {
      throw new Error("Invalid HTTP response from bridge.");
    }
    var rawBody = response.substring(sepIdx + 4);
    return JSON.parse(rawBody);
  }

  // --- Gather Active AE Context ---
  function gatherContext() {
    var ctx = {
      appVersion: app.version,
      numItems: app.project ? app.project.numItems : 0,
      projectFile: (app.project && app.project.file) ? app.project.file.fsName : null,
      activeComp: null
    };
    if (app.project && app.project.activeItem && app.project.activeItem instanceof CompItem) {
      var comp = app.project.activeItem;
      var layers = [];
      var maxLayers = Math.min(comp.numLayers, 50);
      for (var i = 1; i <= maxLayers; i++) {
        var l = comp.layer(i);
        layers.push({
          index: l.index,
          name: l.name,
          inPoint: l.inPoint,
          outPoint: l.outPoint,
          enabled: l.enabled,
          selected: l.selected
        });
      }
      ctx.activeComp = {
        name: comp.name,
        width: comp.width,
        height: comp.height,
        frameRate: comp.frameRate,
        duration: comp.duration,
        time: comp.time,
        numLayers: comp.numLayers,
        layers: layers
      };
    }
    return ctx;
  }

  function getSetting(key, fallback) {
    if (app.settings.haveSetting(SETTINGS_SECTION, key)) {
      return app.settings.getSetting(SETTINGS_SECTION, key);
    }
    return fallback;
  }

  function saveSetting(key, val) {
    app.settings.saveSetting(SETTINGS_SECTION, key, String(val));
  }

  // --- Build ScriptUI Panel ---
  function buildUI(thisObj) {
    var win = (thisObj instanceof Panel)
      ? thisObj
      : new Window("palette", "AE AI Prompt", undefined, { resizeable: true });

    win.orientation = "column";
    win.alignChildren = ["fill", "top"];
    win.spacing = 8;
    win.margins = 10;

    // Header & Bridge Status
    var topRow = win.add("group");
    topRow.orientation = "row";
    topRow.alignChildren = ["fill", "center"];
    var titleText = topRow.add("statictext", undefined, "AE AI Prompt (Antigravity SDK)");
    var checkBtn = topRow.add("button", undefined, "Check Bridge");
    checkBtn.alignment = ["right", "center"];

    // Settings Panel
    var settingsPanel = win.add("panel", undefined, "Settings");
    settingsPanel.orientation = "column";
    settingsPanel.alignChildren = ["fill", "top"];
    settingsPanel.spacing = 6;
    settingsPanel.margins = 8;

    var keyRow = settingsPanel.add("group");
    keyRow.orientation = "row";
    keyRow.alignChildren = ["left", "center"];
    keyRow.add("statictext", undefined, "API Key:");
    var apiKeyInput = keyRow.add("edittext", undefined, getSetting("apiKey", ""), { noecho: true });
    apiKeyInput.alignment = ["fill", "center"];
    apiKeyInput.helpTip = "Optional if GEMINI_API_KEY env var is set on the bridge server.";

    var modelRow = settingsPanel.add("group");
    modelRow.orientation = "row";
    modelRow.alignChildren = ["left", "center"];
    modelRow.add("statictext", undefined, "Model:");
    var modelDropdown = modelRow.add("dropdownlist", undefined, ["gemini-2.5-flash", "gemini-2.5-pro"]);
    var savedModel = getSetting("model", "gemini-2.5-flash");
    modelDropdown.selection = (savedModel === "gemini-2.5-pro") ? 1 : 0;

    modelRow.add("statictext", undefined, "Port:");
    var portInput = modelRow.add("edittext", undefined, getSetting("port", "3456"));
    portInput.characters = 6;

    // Prompt Input
    win.add("statictext", undefined, "Prompt:");
    var promptInput = win.add("edittext", undefined, "", { multiline: true, wantReturn: true });
    promptInput.preferredSize = [280, 80];
    promptInput.alignment = ["fill", "top"];

    // Action Buttons
    var btnRow = win.add("group");
    btnRow.orientation = "row";
    btnRow.alignChildren = ["fill", "center"];
    var runBtn = btnRow.add("button", undefined, "Run Prompt");
    var undoBtn = btnRow.add("button", undefined, "Undo");
    var clearBtn = btnRow.add("button", undefined, "Clear Log");

    // Output Log
    win.add("statictext", undefined, "Log:");
    var logBox = win.add("edittext", undefined, "Ready. Start bridge (start-bridge.bat) and enter a prompt.", {
      multiline: true,
      readonly: true
    });
    logBox.preferredSize = [280, 140];
    logBox.alignment = ["fill", "fill"];

    function appendLog(msg) {
      logBox.text = logBox.text + "\n\n" + msg;
    }

    checkBtn.onClick = function () {
      var port = parseInt(portInput.text, 10) || 3456;
      saveSetting("port", port);
      try {
        var res = httpRequest("127.0.0.1", port, "GET", "/health", null);
        if (res && res.ok) {
          appendLog("[Bridge OK] Backend: " + res.defaultBackend + " | Model: " + res.defaultModel);
        } else {
          appendLog("[Bridge Error] Unexpected response.");
        }
      } catch (e) {
        appendLog("[Bridge Offline] " + e.message);
      }
    };

    runBtn.onClick = function () {
      var promptText = promptInput.text;
      if (!promptText || promptText.replace(/\s+/g, "") === "") {
        appendLog("[Warning] Please enter a prompt first.");
        return;
      }

      var port = parseInt(portInput.text, 10) || 3456;
      var apiKey = apiKeyInput.text || "";
      var model = modelDropdown.selection ? modelDropdown.selection.text : "gemini-2.5-flash";

      saveSetting("apiKey", apiKey);
      saveSetting("model", model);
      saveSetting("port", port);

      appendLog("> " + promptText);

      try {
        var context = gatherContext();
        var res = httpRequest("127.0.0.1", port, "POST", "/prompt", {
          prompt: promptText,
          context: context,
          apiKey: apiKey || undefined,
          model: model
        });

        if (!res || !res.ok) {
          appendLog("[AI Error] " + (res && res.error ? res.error : "Unknown error"));
          return;
        }

        appendLog("[AI] " + res.summary);

        app.beginUndoGroup("AI Prompt: " + promptText.substring(0, 30));
        try {
          eval("(function(){\n" + res.extendscript + "\n})();");
          appendLog("[Done] Executed successfully.");
        } catch (aeErr) {
          appendLog("[ExtendScript Error] " + aeErr.message + (aeErr.line ? " (line " + aeErr.line + ")" : ""));
        } finally {
          app.endUndoGroup();
        }
      } catch (err) {
        appendLog("[Error] " + err.message);
      }
    };

    undoBtn.onClick = function () {
      app.executeCommand(16); // Undo command ID in After Effects
      appendLog("[Undo] Executed Undo.");
    };

    clearBtn.onClick = function () {
      logBox.text = "";
    };

    win.onResizing = win.onResize = function () {
      this.layout.resize();
    };

    if (win instanceof Window) {
      win.center();
      win.show();
    } else {
      win.layout.layout(true);
    }
    return win;
  }

  buildUI(thisObj);
})(this);
