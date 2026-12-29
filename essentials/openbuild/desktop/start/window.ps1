# The window of a process as "<width>x<height>", or nothing; with a file, also a picture of it: window.ps1 <pid> [file]
param([int]$Id, [string]$File)
$ErrorActionPreference = 'Stop'
$process = Get-Process -Id $Id -ErrorAction SilentlyContinue
if (-not $process -or $process.MainWindowHandle -eq 0) { exit 0 }
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Window {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr target, uint flags);
}
'@
$window = $process.MainWindowHandle
$rect = New-Object Window+Rect
if (-not [Window]::IsWindowVisible($window) -or -not [Window]::GetWindowRect($window, [ref]$rect)) { exit 0 }
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -lt 300 -or $height -lt 200) { exit 0 }
if ($File) {
  $picture = New-Object Drawing.Bitmap $width, $height
  $graphics = [Drawing.Graphics]::FromImage($picture)
  $target = $graphics.GetHdc()
  # 2: also what the graphics card draws, and it works on a machine nobody is looking at.
  $drawn = [Window]::PrintWindow($window, $target, 2)
  $graphics.ReleaseHdc($target)
  if (-not $drawn) { throw 'Windows made no picture of the window' }
  $picture.Save($File, [Drawing.Imaging.ImageFormat]::Png)
}
"${width}x${height}"
