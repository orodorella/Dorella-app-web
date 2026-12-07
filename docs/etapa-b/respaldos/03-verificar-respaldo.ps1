<#
.SYNOPSIS
  Verifica un respaldo SIN conectarse a ninguna base: huellas SHA-256, lectura del índice del .dump con pg_restore --list,
  presencia de las tablas esenciales y de los manifiestos. Solo lee archivos locales; no escribe nada salvo el informe en pantalla.
#>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutDir, [string]$Prefijo, [string]$PgImage = 'postgres:17')
$ErrorActionPreference = 'Stop'
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
if (-not $Prefijo) { $Prefijo = (Get-ChildItem $OutDir -Filter '*-SHA256SUMS.txt' | Sort-Object Name | Select-Object -Last 1).Name -replace '-SHA256SUMS\.txt$', '' }
if (-not $Prefijo) { Write-Host 'ERROR: no hay respaldo (SHA256SUMS) en la carpeta.' -ForegroundColor Red; exit 1 }
$ok = $true
function Check($name, $cond, $detail) { if ($cond) { Write-Host ("PASS  {0}  {1}" -f $name, $detail) -ForegroundColor Green } else { Write-Host ("FALLA {0}  {1}" -f $name, $detail) -ForegroundColor Red; $script:ok = $false } }

# 1) Huellas
$sumFile = Join-Path $OutDir "$Prefijo-SHA256SUMS.txt"
foreach ($line in Get-Content $sumFile) {
  $h, $n = $line -split '\s+', 2
  $p = Join-Path $OutDir $n
  Check "sha256 $n" ((Test-Path $p) -and ((Get-FileHash $p -Algorithm SHA256).Hash.ToLower() -eq $h)) ''
}
# 2) Tamaños no nulos
Get-ChildItem $OutDir -File | Where-Object { $_.Name -like "$Prefijo-*" } | ForEach-Object { Check "tamaño $($_.Name)" ($_.Length -gt 0) ('{0:N0} bytes' -f $_.Length) }
# 3) Índice del .dump legible y con las tablas esenciales
$dump = Join-Path $OutDir "$Prefijo-public.dump"
$lista = & docker run --rm -v "${OutDir}:/out:ro" $PgImage pg_restore --list "/out/$Prefijo-public.dump" 2>&1 | Out-String
Check 'pg_restore --list (índice legible)' ($LASTEXITCODE -eq 0) ''
$entradas = ($lista -split "`n" | Where-Object { $_ -and $_ -notmatch '^;' }).Count
Check 'entradas en el índice' ($entradas -gt 50) "$entradas"
foreach ($t in 'users', 'orders', 'order_items', 'products', 'categories', 'inventory_lots', 'inventory_movements', 'audit_log', 'app_settings', '_prisma_migrations') {
  Check "datos de public.$t" ($lista -match "TABLE DATA public $t ") ''
}
$crit = & docker run --rm -v "${OutDir}:/out:ro" $PgImage pg_restore --list "/out/$Prefijo-criticas.dump" 2>&1 | Out-String
Check 'respaldo de tablas críticas legible' ($LASTEXITCODE -eq 0 -and $crit -match 'TABLE DATA public users ') ''
# 3b) Datos opcionales de auth / metadatos de storage: el número de filas de cada COPY debe cuadrar con el manifiesto
function CopyRows([string]$file, [string]$tabla) {
  $n = 0; $dentro = $false
  foreach ($l in [IO.File]::ReadLines($file)) {
    if (-not $dentro -and $l -match ("^COPY " + [regex]::Escape($tabla) + " \(.*\) FROM stdin;")) { $dentro = $true; continue }
    if ($dentro) { if ($l -eq '\.') { return $n }; $n++ }
  }
  return -1
}
function LeerMeta($f) { $h = @{}; foreach ($l in Get-Content $f) { if ($l -match '^(meta:[^|]+)\|(\d+)$') { $h[$Matches[1]] = [long]$Matches[2] } }; $h }
$manA = LeerMeta (Join-Path $OutDir "$Prefijo-manifiesto-antes.txt"); $manD = LeerMeta (Join-Path $OutDir "$Prefijo-manifiesto-despues.txt")
foreach ($par in @(@('auth', "$Prefijo-auth.sql", @('auth.users', 'auth.identities')), @('storage', "$Prefijo-storage-meta.sql", @('storage.buckets', 'storage.objects')))) {
  $f = Join-Path $OutDir $par[1]
  if (Test-Path $f) {
    foreach ($t in $par[2]) { $c = CopyRows $f $t; $lo = [Math]::Min($manA["meta:$t"], $manD["meta:$t"]); $hi = [Math]::Max($manA["meta:$t"], $manD["meta:$t"]); Check "filas de $t en el respaldo opcional" ($c -ge $lo -and $c -le $hi) "$c filas (manifiesto $lo..$hi)" }
  } else { Write-Host ("INFO  {0}: no incluido en este respaldo (opcional)" -f $par[0]) -ForegroundColor Yellow }
}
# 4) Manifiestos
foreach ($m in 'antes', 'despues') { $f = Join-Path $OutDir "$Prefijo-manifiesto-$m.txt"; Check "manifiesto $m" ((Test-Path $f) -and (Get-Content $f | Where-Object { $_ -like 'tabla:*' }).Count -gt 5) '' }
Write-Host ''
if ($ok) { Write-Host 'RESULTADO: RESPALDO VÁLIDO (integridad e índice). Falta el ensayo de restauración (04).' -ForegroundColor Green; exit 0 }
else { Write-Host 'RESULTADO: RESPALDO NO VÁLIDO. No migrar.' -ForegroundColor Red; exit 2 }
