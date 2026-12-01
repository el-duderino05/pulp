# SPDX-License-Identifier: MPL-2.0
# Builds the import sample library from one master document. Run by hand, on this PC only:
#   powershell -ExecutionPolicy Bypass -File make-samples.ps1 [-Long]
# Word (COM) writes master.docx, word.odt and word.rtf. LibreOffice (headless) converts master.docx
# to lo.odt and lo.rtf. With -Long the same content is repeated to about 100,000 words (long-*, gitignored).
param([switch]$Long)
$ErrorActionPreference = 'Stop'
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$soffice = 'C:\Program Files\LibreOffice\program\soffice.exe'
function U([string]$s) { [regex]::Unescape($s) }   # keeps this file ASCII-only
function Save-As($d, [string]$path, [int]$fmt) { $p = [ref]$path; $f = [ref]$fmt; $d.SaveAs2($p, $f) }

$png = Join-Path $dir 'image.png'
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 40, 40
$g = [System.Drawing.Graphics]::FromImage($bmp); $g.Clear([System.Drawing.Color]::SteelBlue); $g.Dispose()
$bmp.Save($png, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Add()
  $sel = $word.Selection
  function Para($style, $text) {
    $sel.Style = $doc.Styles.Item([int]$style)
    $sel.TypeText($text); $sel.TypeParagraph()
  }
  function Run($text, $b = $false, $i = $false, $u = $false, $s = $false, $sub = $false, $sup = $false) {
    $f = $sel.Font
    $f.Bold = [int]$b; $f.Italic = [int]$i; $f.Underline = [int]$u; $f.StrikeThrough = [int]$s
    $f.Subscript = [int]$sub; $f.Superscript = [int]$sup
    $sel.TypeText($text)
    $f.Reset()
  }
  $normal = -1
  # Headings (built-in style constants, not names)
  Para -2 'Heading One'
  Para -3 'Heading Two'
  Para -4 'Heading Three'
  # Inline formatting, each alone and in combination
  $sel.Style = $doc.Styles.Item($normal)
  Run 'bold' $true; $sel.TypeText(' ')
  Run 'italic' $false $true; $sel.TypeText(' ')
  Run 'underline' $false $false $true; $sel.TypeText(' ')
  Run 'strike' $false $false $false $true; $sel.TypeText(' ')
  Run 'sub' $false $false $false $false $true; $sel.TypeText(' ')
  Run 'sup' $false $false $false $false $false $true; $sel.TypeText(' ')
  Run 'bolditalic' $true $true; $sel.TypeText(' ')
  Run 'boldunderlinestrike' $true $false $true $true
  $sel.TypeParagraph()
  # Line break inside a paragraph
  $sel.TypeText('First line'); $sel.InsertBreak(6); $sel.TypeText('second line'); $sel.TypeParagraph()
  # Bullet list nested two deep
  $start = $sel.Start
  $sel.TypeText('Bullet one'); $sel.TypeParagraph()
  $sel.TypeText('Bullet nested'); $sel.TypeParagraph()
  $sel.TypeText('Bullet two'); $sel.TypeParagraph()
  $r = $doc.Range($start, $sel.Start - 1)
  $bt = $doc.ListTemplates.Add($true)
  foreach ($n in 1..2) {
    $lev = $bt.ListLevels.Item($n)
    $lev.NumberFormat = [string][char]0xF0B7; $lev.NumberStyle = 23; $lev.Font.Name = "Symbol"
  }
  $r.ListFormat.ApplyListTemplate($bt, $false)
  $doc.Range($start, $sel.Start).Paragraphs.Item(2).Range.ListFormat.ListLevelNumber = 2
  # Numbered list starting at 3
  $start = $sel.Start
  $sel.TypeText('Third'); $sel.TypeParagraph()
  $sel.TypeText('Fourth'); $sel.TypeParagraph()
  $lt = $doc.ListTemplates.Add($false)
  $lt.ListLevels.Item(1).NumberStyle = 0
  $lt.ListLevels.Item(1).NumberFormat = '%1.'
  $lt.ListLevels.Item(1).StartAt = 3
  $doc.Range($start, $sel.Start - 1).ListFormat.ApplyListTemplate($lt, $false)
  # Quote
  $sel.Style = $doc.Styles.Item($normal)
  Para -181 'A quoted line.'
  $sel.Style = $doc.Styles.Item($normal)
  # Portuguese, smart quotes, em dash; Greek, Chinese, Arabic
  $sel.TypeText((U 'Ol\u00e1, \u00e7a va \u2014 \u201caspas inteligentes\u201d, \u2018simples\u2019, a\u00e7\u00e3o, cora\u00e7\u00f5es, \u00fcber.')); $sel.TypeParagraph()
  $sel.TypeText((U 'Greek: \u0393\u03b5\u03b9\u03ac \u03c3\u03bf\u03c5 \u039a\u03cc\u03c3\u03bc\u03b5. Chinese: \u4f60\u597d\uff0c\u4e16\u754c\u3002 Arabic: \u0645\u0631\u062d\u0628\u0627 \u0628\u0627\u0644\u0639\u0627\u0644\u0645.')); $sel.TypeParagraph()
  # Things Pulp cannot hold yet: table, footnote, image, comment, tracked insert/delete, text box
  $t = $doc.Tables.Add($sel.Range, 2, 2)
  $t.Cell(1,1).Range.Text = 'A1'; $t.Cell(1,2).Range.Text = 'B1'
  $t.Cell(2,1).Range.Text = 'A2'; $t.Cell(2,2).Range.Text = 'B2'
  $sel.EndKey(6) | Out-Null
  $sel.TypeText('Footnote here'); $doc.Footnotes.Add($sel.Range, [Type]::Missing, 'The footnote text.') | Out-Null
  $sel.EndKey(6) | Out-Null; $sel.TypeParagraph()
  $doc.InlineShapes.AddPicture($png, $false, $true, $sel.Range) | Out-Null
  $sel.EndKey(6) | Out-Null; $sel.TypeParagraph()
  $cs = $sel.Start; $sel.TypeText('Commented words'); $doc.Comments.Add($doc.Range($cs, $sel.Start), 'The comment text.') | Out-Null
  $sel.EndKey(6) | Out-Null; $sel.TypeParagraph()
  $sel.TypeText('Keep this. ')
  $doc.TrackRevisions = $false
  $ds = $sel.Start; $sel.TypeText('Deleted words.'); $de = $sel.Start
  $doc.TrackRevisions = $true
  $doc.Range($ds, $de).Delete() | Out-Null
  $sel.EndKey(6) | Out-Null
  $sel.TypeText('Inserted words.')
  $doc.TrackRevisions = $false
  $sel.TypeParagraph()
  $tb = $doc.Shapes.AddTextbox(1, 72, 72, 200, 40, $sel.Range)
  $tb.TextFrame.TextRange.Text = 'Text box content'
  $sel.EndKey(6) | Out-Null
  $sel.TypeText('After the text box.')

  $master = Join-Path $dir 'master.docx'
  Save-As $doc $master 16
  Save-As $doc (Join-Path $dir "word.odt") 23
  Save-As $doc (Join-Path $dir "word.rtf") 6
  $doc.Close(0)
  if ($Long) {
    $d2 = $word.Documents.Open($master)
    $words = ($d2.Content.Text -split '\s+' | Where-Object { $_ }).Count
    # m copies, then k doublings: lands near 100,000 words without hundreds of slow pastes
    $k = [math]::Floor([math]::Log(100000 / $words, 2))
    $m = [math]::Max(1, [math]::Round(100000 / ($words * [math]::Pow(2, $k))))
    $s2 = $word.Selection
    $d2.Content.Copy()
    for ($j = 1; $j -lt $m; $j++) { $s2.EndKey(6) | Out-Null; $s2.Paste() }
    for ($j = 0; $j -lt $k; $j++) { $d2.Content.Copy(); $s2.EndKey(6) | Out-Null; $s2.Paste() }
    Save-As $d2 (Join-Path $dir "long.docx") 16
    Save-As $d2 (Join-Path $dir "long-word.odt") 23
    Save-As $d2 (Join-Path $dir "long-word.rtf") 6
    $d2.Close(0)
  }
} catch { Write-Host $_.InvocationInfo.PositionMessage; throw } finally {
  $q = [ref]0; $word.Quit($q)
  [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)
}

$loProfile = Join-Path $env:TEMP 'pulp-lo-profile'
$uri = 'file:///' + ($loProfile -replace '\\', '/')
function Convert-Lo($srcName, $fmt, $outName) {
  $out = Join-Path $env:TEMP 'pulp-lo-out'
  New-Item -ItemType Directory -Force $out | Out-Null
  & $soffice "-env:UserInstallation=$uri" --headless --convert-to $fmt --outdir $out (Join-Path $dir $srcName) | Out-Null
  Move-Item -Force (Join-Path $out ([IO.Path]::GetFileNameWithoutExtension($srcName) + '.' + $fmt)) (Join-Path $dir $outName)
}
try {
  Convert-Lo 'master.docx' 'odt' 'lo.odt'
  Convert-Lo 'master.docx' 'rtf' 'lo.rtf'
  if ($Long) { Convert-Lo 'long.docx' 'odt' 'long-lo.odt'; Convert-Lo 'long.docx' 'rtf' 'long-lo.rtf' }
} catch { Write-Host $_.InvocationInfo.PositionMessage; throw }
# No cleanup needed: `--convert-to` runs headless and exits on its own, and the call is piped to Out-Null so it is waited for.
Remove-Item -ErrorAction SilentlyContinue $png
