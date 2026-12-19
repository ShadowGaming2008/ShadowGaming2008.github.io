$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
$items = Get-Content -LiteralPath $env:CHATLOOP_AVATAR_INPUT -Raw -Encoding UTF8 | ConvertFrom-Json
$background = [System.Windows.Media.LinearGradientBrush]::new(
    [System.Windows.Media.ColorConverter]::ConvertFromString('#A78BFA'),
    [System.Windows.Media.ColorConverter]::ConvertFromString('#41358D'), 35)
$white = [System.Windows.Media.Brushes]::White
$ink = [System.Windows.Media.BrushConverter]::new().ConvertFromString('#A61A1441')
foreach ($item in $items) {
    $visual = [System.Windows.Media.DrawingVisual]::new()
    $drawing = $visual.RenderOpen()
    $drawing.DrawRectangle($background, $null, [System.Windows.Rect]::new(0, 0, 128, 128))
    $drawing.PushTransform([System.Windows.Media.TranslateTransform]::new(26, 26))
    $drawing.PushTransform([System.Windows.Media.ScaleTransform]::new(76 / 24, 76 / 24))
    for ($index = 0; $index -lt $item.paths.Count; $index++) {
        $geometry = [System.Windows.Media.Geometry]::Parse('F1 ' + $item.paths[$index])
        $brush = if ($index -eq 0) { $white } else { $ink }
        $drawing.DrawGeometry($brush, $null, $geometry)
    }
    $drawing.Pop()
    $drawing.Pop()
    $drawing.Close()
    $bitmap = [System.Windows.Media.Imaging.RenderTargetBitmap]::new(
        128, 128, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $encoder = [System.Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $stream = [System.IO.File]::Create((Join-Path $env:CHATLOOP_AVATAR_OUTPUT ($item.name + '.png')))
    try { $encoder.Save($stream) } finally { $stream.Dispose() }
}
