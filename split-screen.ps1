param(
  [double]$AeWidthRatio = 0.60
)

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class Win32Layout {
  [DllImport("user32.dll")]
  public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool SystemParametersInfo(int uiAction, int uiParam, out RECT pvParam, int fWinIni);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
}
"@

$workArea = New-Object Win32Layout+RECT
[Win32Layout]::SystemParametersInfo(0x0030, 0, [ref]$workArea, 0) | Out-Null

$screenW = $workArea.Right - $workArea.Left
$screenH = $workArea.Bottom - $workArea.Top
$aeW = [int]($screenW * $AeWidthRatio)
$agyW = $screenW - $aeW

$aeProc = Get-Process -Name "AfterFX" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
$agyProc = Get-Process -ErrorAction SilentlyContinue | Where-Object {
  $_.MainWindowHandle -ne 0 -and ($_.ProcessName -match "antigravity" -or $_.MainWindowTitle -match "Antigravity")
} | Select-Object -First 1

if ($aeProc) {
  [Win32Layout]::ShowWindow($aeProc.MainWindowHandle, 9) | Out-Null # SW_RESTORE
  [Win32Layout]::MoveWindow($aeProc.MainWindowHandle, $workArea.Left, $workArea.Top, $aeW, $screenH, $true) | Out-Null
  Write-Host "After Effects positioned on left ($([int]($AeWidthRatio * 100))%: ${aeW}x${screenH})"
} else {
  Write-Warning "After Effects window not found."
}

if ($agyProc) {
  [Win32Layout]::ShowWindow($agyProc.MainWindowHandle, 9) | Out-Null
  [Win32Layout]::MoveWindow($agyProc.MainWindowHandle, $workArea.Left + $aeW, $workArea.Top, $agyW, $screenH, $true) | Out-Null
  Write-Host "Antigravity positioned on right ($([int]((1 - $AeWidthRatio) * 100))%: ${agyW}x${screenH})"
} else {
  Write-Warning "Antigravity window not found."
}
