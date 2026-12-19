$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore, WindowsBase
$items = Get-Content -LiteralPath $env:CHATLOOP_MASK_INPUT -Raw -Encoding UTF8 | ConvertFrom-Json
$white = [System.Windows.Media.Brushes]::White

function Save-Mask($visual, $name) {
    $bitmap = [System.Windows.Media.Imaging.RenderTargetBitmap]::new(
        256, 256, 96, 96, [System.Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $encoder = [System.Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $stream = [System.IO.File]::Create((Join-Path $env:CHATLOOP_MASK_OUTPUT ($name + '.png')))
    try { $encoder.Save($stream) } finally { $stream.Dispose() }
}

foreach ($glyph in $items.glyphs) {
    for ($index = 0; $index -lt $glyph.paths.Count; $index++) {
        $visual = [System.Windows.Media.DrawingVisual]::new()
        $drawing = $visual.RenderOpen()
        $drawing.PushTransform([System.Windows.Media.TranslateTransform]::new(40.96, 40.96))
        $drawing.PushTransform([System.Windows.Media.ScaleTransform]::new(174.08 / 24, 174.08 / 24))
        $geometry = [System.Windows.Media.Geometry]::Parse('F1 ' + $glyph.paths[$index])
        $drawing.DrawGeometry($white, $null, $geometry)
        $drawing.Pop()
        $drawing.Pop()
        $drawing.Close()
        $layer = if ($index -eq 0) { 'base' } else { 'detail' }
        Save-Mask $visual ($glyph.name + '-' + $layer)
    }
}

$typeface = [System.Windows.Media.Typeface]::new(
    [System.Windows.Media.FontFamily]::new('Segoe UI'),
    [System.Windows.FontStyles]::Normal, [System.Windows.FontWeights]::Bold,
    [System.Windows.FontStretches]::Normal)
foreach ($letter in $items.letters) {
    $visual = [System.Windows.Media.DrawingVisual]::new()
    $drawing = $visual.RenderOpen()
    $text = [System.Windows.Media.FormattedText]::new(
        [string]$letter, [System.Globalization.CultureInfo]::InvariantCulture,
        [System.Windows.FlowDirection]::LeftToRight, $typeface, 107.52, $white, 1.0)
    $drawing.DrawText($text, [System.Windows.Point]::new(
        (256 - $text.WidthIncludingTrailingWhitespace) / 2, (256 - $text.Height) / 2))
    $drawing.Close()
    Save-Mask $visual ('letter-' + ([int][char]$letter).ToString('x'))
}
