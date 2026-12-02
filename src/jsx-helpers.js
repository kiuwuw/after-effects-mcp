/**
 * ExtendScript (ES3) helpers and script wrapper for Adobe After Effects 2022.
 */

export const ES3_JSON_POLYFILL = `
if (typeof JSON === "undefined") {
  var JSON = {};
}
if (typeof JSON.stringify !== "function") {
  JSON.stringify = (function () {
    var escapable = /[\\\\"\\x00-\\x1f\\x7f-\\x9f\\u00ad\\u0600-\\u0604\\u070f\\u17b4\\u17b5\\u200c-\\u200f\\u2028-\\u202f\\u2060-\\u206f\\ufeff\\ufff0-\\uffff]/g;
    var meta = {
      "\\b": "\\\\b",
      "\\t": "\\\\t",
      "\\n": "\\\\n",
      "\\f": "\\\\f",
      "\\r": "\\\\r",
      "\\"": "\\\\\\"",
      "\\\\": "\\\\\\\\"
    };
    function quote(string) {
      escapable.lastIndex = 0;
      return escapable.test(string)
        ? "\\"" + string.replace(escapable, function (a) {
            var c = meta[a];
            return typeof c === "string"
              ? c
              : "\\\\u" + ("0000" + a.charCodeAt(0).toString(16)).slice(-4);
          }) + "\\""
        : "\\"" + string + "\\"";
    }
    function str(key, holder) {
      var i, k, v, length, partial, value = holder[key];
      if (value && typeof value === "object" && typeof value.toJSON === "function") {
        value = value.toJSON(key);
      }
      switch (typeof value) {
        case "string":
          return quote(value);
        case "number":
          return isFinite(value) ? String(value) : "null";
        case "boolean":
        case "null":
          return String(value);
        case "object":
          if (!value) return "null";
          partial = [];
          if (Object.prototype.toString.apply(value) === "[object Array]") {
            length = value.length;
            for (i = 0; i < length; i += 1) {
              partial[i] = str(i, value) || "null";
            }
            return "[" + partial.join(",") + "]";
          }
          for (k in value) {
            if (Object.prototype.hasOwnProperty.call(value, k)) {
              v = str(k, value);
              if (v) {
                partial.push(quote(k) + ":" + v);
              }
            }
          }
          return "{" + partial.join(",") + "}";
      }
      return undefined;
    }
    return function (value) {
      return str("", { "": value });
    };
  })();
}
`;

export const AE_COMMON_HELPERS = `
function __aeFindComp(compName) {
  if (!app.project) {
    throw new Error("No After Effects project is open.");
  }
  if (compName) {
    for (var i = 1; i <= app.project.numItems; i++) {
      var item = app.project.item(i);
      if (item instanceof CompItem && item.name === compName) {
        return item;
      }
    }
    throw new Error("Composition not found: " + compName);
  }
  if (app.project.activeItem && app.project.activeItem instanceof CompItem) {
    return app.project.activeItem;
  }
  throw new Error("No composition specified and no active composition is selected.");
}

function __aeFindLayer(comp, layerIdentifier) {
  if (typeof layerIdentifier === "number") {
    if (layerIdentifier < 1 || layerIdentifier > comp.numLayers) {
      throw new Error("Layer index out of range: " + layerIdentifier + " (1.." + comp.numLayers + ")");
    }
    return comp.layer(layerIdentifier);
  }
  if (typeof layerIdentifier === "string") {
    var layer = comp.layer(layerIdentifier);
    if (!layer) {
      throw new Error("Layer not found: " + layerIdentifier);
    }
    return layer;
  }
  throw new Error("Invalid layer identifier. Provide a 1-based layer index or layer name.");
}

function __aeResolveProperty(layer, propPath) {
  var parts = propPath.split(".");
  var current = layer;
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    if (typeof current.property === "function") {
      var next = current.property(part);
      if (!next && i === 0 && (part === "Transform" || part === "ADBE Transform Group")) {
        next = current.property("ADBE Transform Group");
      }
      if (!next && i === 0 && (part === "Effects" || part === "ADBE Effect Parade")) {
        next = current.property("ADBE Effect Parade");
      }
      if (!next && i === 0 && (part === "Text" || part === "ADBE Text Properties")) {
        next = current.property("ADBE Text Properties");
      }
      if (!next) {
        throw new Error("Property not found at segment '" + part + "' in path '" + propPath + "'");
      }
      current = next;
    } else {
      throw new Error("Cannot traverse property '" + part + "' in path '" + propPath + "'");
    }
  }
  return current;
}

function __aeGetLayerType(layer) {
  if (layer instanceof TextLayer) return "text";
  if (layer instanceof ShapeLayer) return "shape";
  if (layer instanceof CameraLayer) return "camera";
  if (layer instanceof LightLayer) return "light";
  if (layer instanceof AVLayer) {
    if (layer.nullLayer) return "null";
    if (layer.adjustmentLayer) return "adjustment";
    if (layer.source && layer.source instanceof CompItem) return "precomp";
    if (layer.source && layer.source.mainSource instanceof SolidSource) return "solid";
    return "av";
  }
  return "unknown";
}

function __aeSerializeLayer(layer) {
  var info = {
    index: layer.index,
    name: layer.name,
    type: __aeGetLayerType(layer),
    enabled: layer.enabled,
    solo: layer.solo,
    shy: layer.shy,
    locked: layer.locked,
    inPoint: layer.inPoint,
    outPoint: layer.outPoint,
    startTime: layer.startTime,
    parentIndex: layer.parent ? layer.parent.index : null,
    threeDLayer: typeof layer.threeDLayer === "boolean" ? layer.threeDLayer : false
  };
  var effectsGroup = layer.property("ADBE Effect Parade");
  if (effectsGroup) {
    var effects = [];
    for (var i = 1; i <= effectsGroup.numProperties; i++) {
      var fx = effectsGroup.property(i);
      effects.push({
        index: i,
        name: fx.name,
        matchName: fx.matchName,
        enabled: fx.enabled
      });
    }
    info.effects = effects;
  }
  return info;
}

function __aeSerializeComp(comp, includeLayers) {
  var data = {
    id: comp.id,
    name: comp.name,
    width: comp.width,
    height: comp.height,
    pixelAspect: comp.pixelAspect,
    duration: comp.duration,
    frameRate: comp.frameRate,
    time: comp.time,
    numLayers: comp.numLayers
  };
  if (includeLayers) {
    data.layers = [];
    for (var i = 1; i <= comp.numLayers; i++) {
      data.layers.push(__aeSerializeLayer(comp.layer(i)));
    }
  }
  return data;
}
`;

/**
 * Escapes a JS string for embedding inside an ExtendScript string literal.
 */
export function escapeJsxString(str) {
  return String(str)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
}

/**
 * Wraps ExtendScript body in a safe IIFE that writes JSON results to `resultPath`.
 */
export function buildExtendScript({ body, resultPath, undoGroupName, includeHelpers = true }) {
  const escapedResultPath = escapeJsxString(resultPath.replace(/\\/g, "/"));
  const undoStart = undoGroupName
    ? `app.beginUndoGroup("${escapeJsxString(undoGroupName)}");`
    : "";
  const undoEnd = undoGroupName ? `app.endUndoGroup();` : "";

  return `
${ES3_JSON_POLYFILL}
${includeHelpers ? AE_COMMON_HELPERS : ""}
(function () {
  var __resultFilePath = "${escapedResultPath}";
  var __tmpFilePath = __resultFilePath + ".tmp";
  var __payload;
  var __undoStarted = false;
  try {
    ${undoStart ? `${undoStart}\n    __undoStarted = true;` : ""}
    var __data = (function () {
      ${body}
    })();
    __payload = { ok: true, data: __data === undefined ? null : __data };
  } catch (err) {
    __payload = {
      ok: false,
      error: {
        message: err && err.message ? String(err.message) : String(err),
        line: err && err.line ? Number(err.line) : null,
        description: err && err.description ? String(err.description) : null
      }
    };
  } finally {
    if (__undoStarted) {
      try { ${undoEnd} } catch (e2) {}
    }
  }

  var __f = new File(__tmpFilePath);
  __f.encoding = "UTF-8";
  if (!__f.open("w")) {
    throw new Error("Failed to open output file for writing: " + __tmpFilePath + ". Ensure 'Allow Scripts to Write Files and Access Network' is enabled in After Effects Preferences > Scripting & Expressions.");
  }
  __f.write(JSON.stringify(__payload));
  __f.close();

  var __finalFile = new File(__resultFilePath);
  if (__finalFile.exists) {
    __finalFile.remove();
  }
  __f.rename(__finalFile.name);
})();
`;
}
