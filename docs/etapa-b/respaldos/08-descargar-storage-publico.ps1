<#
.SYNOPSIS
  Copia LOCAL de los archivos del bucket PÚBLICO «products» de Supabase Storage, SIN credenciales y SOLO LECTURA.
  - La lista de objetos sale del respaldo T0 ya hecho (<prefijo>-storage-meta.sql): nombre, tamaño y eTag (MD5) de cada objeto.
  - Cada archivo se baja con UN GET anónimo a  <BaseUrl>/storage/v1/object/public/<bucket>/<ruta>  (lo mismo que hace cualquier visitante de la tienda).
  - No usa ninguna clave, ni la service_role, ni la API S3, ni psql; no existe en el script ningún PUT/POST/DELETE/PATCH.
  - Solo escribe en -OutDir (archivo .part y luego renombra). Jamás borra nada (ni local ni remoto); si un archivo ya existe y es correcto, lo reutiliza.
  - Verifica tamaño y MD5 de CADA archivo contra los metadatos y deja un informe CSV con las discrepancias (404, tamaño, MD5, error).
  -SoloPrueba N descarga únicamente N objetos (para validar antes de bajar todo).
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$MetaFile,          # ...-storage-meta.sql del respaldo T0
  [Parameter(Mandatory)][string]$BaseUrl,           # https://<ref>.supabase.co  (sin / final)
  [Parameter(Mandatory)][string]$OutDir,            # p. ej. C:\Respaldos-Seguros\Dorella\T0\storage-products
  [string]$Bucket = 'products',
  [int]$SoloPrueba = 0,
  [int]$PausaMs = 150,                              # pausa entre peticiones (no saturar la tienda)
  [switch]$LocalTest                                # pruebas contra http://127.0.0.1 (sin la confirmación)
)
$ErrorActionPreference = 'Stop'
function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }
$BS = [string][char]92

# --- Salvaguardas -----------------------------------------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $MetaFile -PathType Leaf)) { Fail "No existe $MetaFile" }
$BaseUrl = $BaseUrl.TrimEnd('/')
if (-not $LocalTest -and $BaseUrl -notmatch '^https://[a-z0-9]{20}\.supabase\.co$') { Fail "BaseUrl debe ser https://<ref de 20 caracteres>.supabase.co (recibido: $BaseUrl)" }
if ($LocalTest -and $BaseUrl -notmatch '^http://(127\.0\.0\.1|localhost)(:\d+)?$') { Fail 'Con -LocalTest solo se admite http://127.0.0.1[:puerto]' }
if ($Bucket -notmatch '^[a-z0-9_-]+$') { Fail 'Nombre de bucket no válido.' }
if (-not (Test-Path -LiteralPath $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
for ($d = $OutDir; $d; $d = Split-Path $d -Parent) { if (Test-Path (Join-Path $d '.git')) { Fail "La carpeta de salida está dentro de un repositorio git ($d)." } }
if (-not $LocalTest) {
  Write-Host "Se descargarán archivos PÚBLICOS de $BaseUrl (bucket $Bucket) con peticiones GET anónimas. No se usa ninguna credencial y no se escribe nada en Supabase." -ForegroundColor Cyan
  if ((Read-Host 'Escribe LEER para continuar') -ne 'LEER') { Fail 'Cancelado.' }
}

# --- Lista de objetos desde el respaldo (COPY storage.objects) ----------------------------------------------------------------
$lines = [IO.File]::ReadAllLines($MetaFile, [Text.Encoding]::UTF8)
$i0 = ($lines | Select-String -Pattern '^COPY storage\.objects ' | Select-Object -First 1).LineNumber
if (-not $i0) { Fail 'El archivo no contiene COPY storage.objects.' }
$cols = ([regex]::Match($lines[$i0 - 1], '\((.*)\)').Groups[1].Value -split ',\s*')
$ci = @{}; for ($k = 0; $k -lt $cols.Count; $k++) { $ci[$cols[$k]] = $k }
foreach ($need in 'bucket_id', 'name', 'metadata') { if (-not $ci.ContainsKey($need)) { Fail "Falta la columna $need en el respaldo." } }
$objs = New-Object System.Collections.Generic.List[object]
for ($k = $i0; $k -lt $lines.Count; $k++) {
  if ($lines[$k] -eq ($BS + '.')) { break }
  $f = $lines[$k] -split "`t"
  if ($f[$ci['bucket_id']] -ne $Bucket) { continue }
  $meta = $null; try { $meta = ($f[$ci['metadata']].Replace($BS + $BS, $BS)) | ConvertFrom-Json } catch { }
  $etag = if ($meta -and $meta.eTag) { ([string]$meta.eTag).Trim('"') } else { $null }
  $objs.Add([pscustomobject]@{ Name = $f[$ci['name']]; Size = $(if ($meta) { [long]$meta.size } else { -1 }); Etag = $etag })
}
Write-Host ("Objetos del bucket '{0}' en el respaldo: {1} | bytes esperados: {2:N0}" -f $Bucket, $objs.Count, ($objs | Where-Object Size -ge 0 | Measure-Object Size -Sum).Sum)
$dups = $objs.Count - ($objs | Select-Object -ExpandProperty Name -Unique).Count
if ($dups -gt 0) { Fail "Hay $dups nombres duplicados en el respaldo." }
$lista = if ($SoloPrueba -gt 0) { @($objs | Select-Object -First $SoloPrueba) } else { $objs.ToArray() }
if ($SoloPrueba -gt 0) { Write-Host "MODO PRUEBA: solo $($lista.Count) objetos." -ForegroundColor Yellow }

# --- Descarga (solo GET) -------------------------------------------------------------------------------------------------------
Add-Type -AssemblyName System.Net.Http
$http = [System.Net.Http.HttpClient]::new(); $http.Timeout = [TimeSpan]::FromSeconds(60)
$http.DefaultRequestHeaders.UserAgent.ParseAdd('dorella-backup-readonly/1.0')
$resultados = New-Object System.Collections.Generic.List[object]
$md5 = [Security.Cryptography.MD5]::Create()
function Get-Md5([string]$path) { $s = [IO.File]::OpenRead($path); try { ([BitConverter]::ToString($md5.ComputeHash($s)) -replace '-', '').ToLower() } finally { $s.Dispose() } }
$n = 0; $bytes = 0L
foreach ($o in $lista) {
  $n++
  $estado = 'OK'; $detalle = ''
  $rel = $o.Name
  if ($rel -match '(^|/)\.\.(/|$)' -or $rel.StartsWith('/') -or $rel -match '[:*?"<>|]' -or $rel.Contains($BS)) { $resultados.Add([pscustomobject]@{ Objeto = $o.Name; Esperado = $o.Size; Local = ''; Estado = 'NOMBRE_NO_SEGURO'; Detalle = 'no se descarga' }); continue }
  $dest = Join-Path $OutDir ($rel -replace '/', $BS)
  $full = [IO.Path]::GetFullPath($dest)
  if (-not $full.StartsWith($OutDir + $BS)) { $resultados.Add([pscustomobject]@{ Objeto = $o.Name; Esperado = $o.Size; Local = ''; Estado = 'NOMBRE_NO_SEGURO'; Detalle = 'sale de la carpeta' }); continue }
  try {
    $ok = $false
    if (Test-Path -LiteralPath $full -PathType Leaf) {
      $fi = Get-Item -LiteralPath $full
      if ($fi.Length -eq $o.Size -and (-not $o.Etag -or (Get-Md5 $full) -eq $o.Etag)) { $ok = $true; $detalle = 'ya existía y es correcto' }
    }
    if (-not $ok) {
      New-Item -ItemType Directory -Force -Path (Split-Path $full -Parent) | Out-Null
      $url = "$BaseUrl/storage/v1/object/public/$Bucket/" + (($rel -split '/' | ForEach-Object { [Uri]::EscapeDataString($_) }) -join '/')
      $resp = $http.GetAsync($url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
      try {
        if (-not $resp.IsSuccessStatusCode) { $estado = "HTTP_$([int]$resp.StatusCode)"; $detalle = 'no descargable' }
        else {
          $part = "$full.part"
          $in = $resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult(); $out = [IO.File]::Create($part)
          try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
          Move-Item -LiteralPath $part -Destination $full -Force
        }
      } finally { $resp.Dispose() }
      Start-Sleep -Milliseconds $PausaMs
    }
    if ($estado -eq 'OK') {
      $len = (Get-Item -LiteralPath $full).Length
      if ($o.Size -ge 0 -and $len -ne $o.Size) { $estado = 'TAMANO_DISTINTO'; $detalle = "esperado $($o.Size) / local $len" }
      elseif ($o.Etag -and (Get-Md5 $full) -ne $o.Etag) { $estado = 'MD5_DISTINTO'; $detalle = 'el contenido no coincide con el eTag' }
      else { $bytes += $len }
    }
  } catch { $estado = 'ERROR'; $detalle = $_.Exception.Message }
  $loc = if (Test-Path -LiteralPath $full) { (Get-Item -LiteralPath $full).Length } else { '' }
  $resultados.Add([pscustomobject]@{ Objeto = $o.Name; Esperado = $o.Size; Local = $loc; Estado = $estado; Detalle = $detalle })
  if ($n % 100 -eq 0) { Write-Host ("  {0}/{1} procesados…" -f $n, $lista.Count) }
}
$http.Dispose()

# --- Informe ---------------------------------------------------------------------------------------------------------------------
$informe = Join-Path $OutDir '_informe-descarga.csv'
$resultados | Export-Csv -LiteralPath $informe -NoTypeInformation -Encoding UTF8
$grupos = $resultados | Group-Object Estado | Sort-Object Name
Write-Host "`nResumen:"; $grupos | ForEach-Object { Write-Host ("  {0,-18} {1}" -f $_.Name, $_.Count) }
$locales = @(Get-ChildItem -LiteralPath $OutDir -Recurse -File | Where-Object { $_.Name -notlike '_informe*' -and $_.Name -notlike '_SHA256SUMS*' -and $_.Extension -ne '.part' })
$conocidos = @{}; foreach ($o in $objs) { $conocidos[($o.Name -replace '/', $BS)] = 1 }
$extra = @($locales | Where-Object { -not $conocidos.ContainsKey($_.FullName.Substring($OutDir.Length + 1)) })
Write-Host ("Archivos locales: {0} ({1:N0} bytes verificados) | archivos locales que NO están en el respaldo de metadatos: {2}" -f $locales.Count, $bytes, $extra.Count)
if ($SoloPrueba -eq 0) {
  $sums = Join-Path $OutDir '_SHA256SUMS.txt'
  $locales | Sort-Object FullName | ForEach-Object { '{0}  {1}' -f (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower(), ($_.FullName.Substring($OutDir.Length + 1) -replace '\\', '/') } | Set-Content -LiteralPath $sums -Encoding UTF8
  Write-Host "SHA-256 de cada archivo: $sums"
}
Write-Host "Informe de discrepancias: $informe"
$malos = @($resultados | Where-Object { $_.Estado -ne 'OK' })
if ($malos.Count -eq 0 -and $extra.Count -eq 0) { Write-Host "`nRESULTADO: COPIA COMPLETA Y VERIFICADA ($($resultados.Count) objetos, tamaño y MD5 coinciden)." -ForegroundColor Green; exit 0 }
Write-Host "`nRESULTADO: HAY DISCREPANCIAS ($($malos.Count) objetos con problema; $($extra.Count) archivos extra). Revisa el informe; no se ha borrado nada." -ForegroundColor Red; exit 2
