$ErrorActionPreference = "Stop"

$source = Join-Path $PSScriptRoot "ae-panel\AE_AI_Prompt.jsx"
$programFilesTarget = "C:\Program Files\Adobe\Adobe After Effects 2022\Support Files\Scripts\ScriptUI Panels"

if (-not (Test-Path $source)) {
  Write-Error "Panel script not found at $source"
  exit 1
}

try {
  if (-not (Test-Path $programFilesTarget)) {
    New-Item -ItemType Directory -Path $programFilesTarget -Force | Out-Null
  }
  Copy-Item -Path $source -Destination (Join-Path $programFilesTarget "AE_AI_Prompt.jsx") -Force
  Write-Host "Installed AE_AI_Prompt.jsx to: $programFilesTarget"
  Write-Host "Restart After Effects 2022 and open: Window > AE_AI_Prompt.jsx"
} catch {
  Write-Warning "Could not write to Program Files (Administrator privileges may be required): $_"
  Write-Host "You can either:"
  Write-Host "  1. Run this script as Administrator, OR"
  Write-Host "  2. Manually copy '$source' into '$programFilesTarget', OR"
  Write-Host "  3. Run it directly in After Effects via File > Scripts > Run Script File..."
  exit 1
}
