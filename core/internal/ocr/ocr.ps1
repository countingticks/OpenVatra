# Reads page images from stdin and answers their text as JSON. Windows PowerShell 5.1 runs it as one -Command argument.
# stdin, little-endian: int32 length and UTF-8 bytes of a language tag, int32 number of pages, then int32 length and
# bytes per page.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]

# 5.1 has no await: the one-parameter AsTask for IAsyncOperation<T> turns an operation into a task to wait for.
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $task.Wait()
  $task.Result
}

$in = New-Object IO.BinaryReader ([Console]::OpenStandardInput())
$wanted = [Text.Encoding]::UTF8.GetString($in.ReadBytes($in.ReadInt32()))
$count = $in.ReadInt32()

$available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
$languages = @($available | Where-Object { $_.LanguageTag -eq $wanted })
if ($languages.Count -eq 0) {
  $own = ''
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
  if ($engine) { $own = $engine.RecognizerLanguage.LanguageTag }
  $languages = @($available | Where-Object { $_.LanguageTag -eq $own }) +
    @($available | Where-Object { $_.LanguageTag -ne $own })
}

$readers = @(foreach ($language in $languages) {
  $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
  if ($engine) {
    # Not New-Object: ConvertTo-Json turns the array it makes into an object.
    @{ language = $language.LanguageTag; engine = $engine; texts = [string[]]::new($count) }
  }
})

if ($readers.Count -gt 0) {
  # A page is decoded once for all languages, and let go before the next: a large one takes hundreds of MB.
  for ($page = 0; $page -lt $count; $page++) {
    $stream = New-Object IO.MemoryStream (,$in.ReadBytes($in.ReadInt32()))
    $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync(
      [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream))) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    foreach ($reader in $readers) {
      $result = Await ($reader.engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
      $reader.texts[$page] = @($result.Lines | ForEach-Object { $_.Text }) -join [string][char]10
    }
    $bitmap.Dispose()
    $stream.Dispose()
  }
}

$read = @($readers | ForEach-Object { @{ language = $_.language; texts = $_.texts } })
# Without -Depth the texts of all pages come back as one string.
$json = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{ read = $read } -Depth 5 -Compress))
$out = [Console]::OpenStandardOutput()
$out.Write($json, 0, $json.Length)
$out.Flush()
