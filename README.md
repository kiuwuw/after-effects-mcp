# After Effects 2022 MCP Server

An MCP (Model Context Protocol) server for controlling **Adobe After Effects 2022** on Windows via ExtendScript (`AfterFX.exe -r`) and headless rendering (`aerender.exe`), plus an optional in-app ScriptUI AI Prompt panel.

## Prerequisites

1. **Node.js 18+**
2. **Adobe After Effects 2022** installed at `C:\Program Files\Adobe\Adobe After Effects 2022\Support Files\AfterFX.exe` (or set `AE_PATH` / `AERENDER_PATH` environment variables).
3. **Enable Script File Writing in After Effects 2022** (required so ExtendScript can return JSON results):
   - Open After Effects 2022
   - Go to **Edit > Preferences > Scripting & Expressions...**
   - Check **"Allow Scripts to Write Files and Access Network"**
   - Click **OK**

## Installation

```bash
git clone https://github.com/<your-username>/after-effects-mcp.git
cd after-effects-mcp
npm install
```

## Available Tools (31)

### Project
- `ae_get_status` — Check if After Effects 2022 is running and inspect active project/item
- `ae_new_project` — Create a new empty project
- `ae_open_project` — Open an `.aep` project file
- `ae_save_project` — Save or Save As `.aep`
- `ae_import_file` — Import video, image, audio, or sequence (optionally into a comp)

### Compositions
- `ae_list_compositions` — List all compositions in the project
- `ae_create_composition` — Create a new composition and open it
- `ae_get_comp_details` — Inspect composition metadata and all layers/effects

### Layers & Typography
- `ae_add_layer` — Add `solid`, `text`, `null`, `shape`, `adjustment`, `camera`, `light`, or `item` layers
- `ae_modify_layer` — Update transform (`position`, `scale`, `rotation`, `opacity`, `anchorPoint`), timing, flags, parent, 3D toggle
- `ae_delete_layer` — Delete a layer by index or name
- `ae_set_text_style` — Update text content, font, size, fill/stroke colors, and justification

### Animation, Effects & Masks
- `ae_set_keyframe` — Set keyframes with optional easing (`linear`, `easeIn`, `easeOut`, `easeInOut`)
- `ae_set_expression` — Set or clear ExtendScript expressions on any property
- `ae_add_effect` — Add effects by matchName or display name with optional property values
- `ae_create_mask` — Create rectangular, elliptical, or custom Bezier masks
- `ae_precompose_layers` — Precompose selected layers into a nested composition
- `ae_add_markers` — Add timeline markers to comps or layers

### Audio, Auto-Cut & Captions
- `ae_analyze_audio_beats` — Analyze audio BPM and beat onset timestamps
- `ae_auto_cut_silence` — Detect and auto-cut silent segments using FFmpeg
- `ae_import_srt_captions` — Import `.srt` subtitles as animated text layers

### Motion Graphics Generators & QA
- `ae_build_camera_and_null_rig` — Build 2-keyframe stacked 3D camera & null rigs
- `ae_build_vox_component` — Generate Vox/editorial-style callouts, highlighters, and charts
- `ae_build_saas_component` — Generate SaaS UI cards, mockups, and Bento grids
- `ae_apply_sound_design` — Apply Low-Pass underwater muffle, Reverb, Delay/Echo, and gain staging
- `ae_set_matte_and_blend` — Configure track mattes and blending modes
- `ae_audit_composition_qa` — Audit composition layers, bounds, fonts, and alignment

### Rendering, Preview & Escape Hatch
- `ae_preview_frame` — Export a PNG frame snapshot for visual inspection
- `ae_add_to_render_queue` — Add a comp to the Render Queue and optionally start rendering
- `ae_render_comp` — Headless CLI render via `aerender.exe`
- `ae_run_extendscript` — Execute custom ExtendScript (ES3) and return JSON

## MCP Client Configuration

Add to your MCP config (e.g., `~/.gemini/config/mcp_config.json`):

```json
{
  "mcpServers": {
    "after-effects-2022": {
      "command": "node",
      "args": ["path/to/after-effects-mcp/src/index.js"],
      "env": {
        "AE_PATH": "C:\\Program Files\\Adobe\\Adobe After Effects 2022\\Support Files\\AfterFX.exe",
        "AERENDER_PATH": "C:\\Program Files\\Adobe\\Adobe After Effects 2022\\Support Files\\aerender.exe"
      }
    }
  }
}
```

## Optional: In-App ScriptUI AI Panel

- `ae-panel/AE_AI_Prompt.jsx` — Dockable ScriptUI panel for After Effects 2022
- `install-panel.ps1` — Installs the panel into After Effects `ScriptUI Panels`
- `start-bridge.bat` — Starts the local bridge server (`src/bridge-server.js`)

## Testing

```bash
npm test
```
