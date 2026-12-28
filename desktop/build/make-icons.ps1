Add-Type -AssemblyName System.Drawing

# Builds Windows icon assets from the 1024px masters rendered from the icon design:
#   build/icon-1024.png        standard mark (house + node + signal arc)
#   build/icon-small-1024.png  simplified thick-stroke mark for 16/24/32px
# Keep this file ASCII-only: PowerShell 5 decodes .ps1 as ANSI, CJK comments can break parsing.
$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$root = Split-Path -Parent $scriptDir
$buildDir = Join-Path $root 'build'
$assetDir = Join-Path $root 'src\assets'
New-Item -ItemType Directory -Force -Path $buildDir, $assetDir | Out-Null

$fullPath = Join-Path $buildDir 'icon-1024.png'
$smallPath = Join-Path $buildDir 'icon-small-1024.png'
if (!(Test-Path $fullPath)) { throw "missing icon master: $fullPath" }
if (!(Test-Path $smallPath)) { $smallPath = $fullPath }

$full = [System.Drawing.Image]::FromFile($fullPath)
$small = [System.Drawing.Image]::FromFile($smallPath)

# Corner radius 22% to match the design preview; corners stay transparent so the
# tile does not look like a hard square on the taskbar / in Explorer.
function New-Scaled([System.Drawing.Image]$img, [int]$size) {
  $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)
  $d = [Math]::Max(4.0, $size * 0.44)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $d, $d, 180, 90)
  $path.AddArc($size - $d, 0, $d, $d, 270, 90)
  $path.AddArc($size - $d, $size - $d, $d, $d, 0, 90)
  $path.AddArc(0, $size - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  $g.SetClip($path)
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, $size, $size)))
  $g.ResetClip()
  $path.Dispose()
  $g.Dispose()
  return $bmp
}

# 16/24/32 use the simplified thick-stroke mark, 48+ use the standard one.
$icoSizes = @(16, 24, 32, 48, 64, 128, 256)
$icoSource = @($small, $small, $small, $full, $full, $full, $full)
$pngs = @()
for ($i = 0; $i -lt $icoSizes.Count; $i++) {
  $bmp = New-Scaled $icoSource[$i] $icoSizes[$i]
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += , $ms.ToArray()
  $bmp.Dispose()
}

$icoPath = Join-Path $buildDir 'icon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$icoSizes.Count)
$offset = 6 + 16 * $icoSizes.Count
for ($i = 0; $i -lt $icoSizes.Count; $i++) {
  $s = $icoSizes[$i]
  if ($s -ge 256) { $b = 0 } else { $b = $s }
  $bw.Write([Byte]$b)
  $bw.Write([Byte]$b)
  $bw.Write([Byte]0)
  $bw.Write([Byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$pngs[$i].Length)
  $bw.Write([UInt32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($data in $pngs) { $bw.Write($data) }
$bw.Flush()
$bw.Close()
$fs.Close()

$trayPath = Join-Path $assetDir 'tray.png'
if (!(Test-Path $trayPath)) {
  $tray = New-Scaled $small 64
  $tray.Save($trayPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $tray.Dispose()
}

$big = New-Scaled $full 512
$big.Save((Join-Path $buildDir 'icon.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$big.Dispose()

$full.Dispose()
$small.Dispose()
Write-Output "icons generated: icon.ico, icon.png, tray.png"
