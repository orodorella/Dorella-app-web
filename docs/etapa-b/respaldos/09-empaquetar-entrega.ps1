<#
.SYNOPSIS
  Empaqueta una copia CIFRADA del respaldo T0 en UN solo .7z (AES-256 —el cifrado de contraseña del formato 7z—, nombres de archivo cifrados con -mhe=on) para entregarla.
  - NO modifica, mueve ni borra nada de la carpeta de origen (solo la lee).
  - NO sube nada a internet ni usa red.
  - La contraseña NO se pasa nunca como argumento, variable, archivo ni historial: 7-Zip la pide directamente en la consola (oculta).
  - Después de crear el .7z lo verifica: (1) los nombres están cifrados, (2) lo extrae a una carpeta temporal PROPIA del script y compara
    cada archivo (nombre, tamaño y SHA-256) con el original, (3) elimina esa carpeta temporal (la única eliminación del script) y
    (4) escribe el SHA-256 del .7z para comprobar la transferencia.
  Los únicos elementos que crea son: la carpeta de destino, el .7z, su .sha256 y la carpeta temporal de verificación (que borra).
#>
[CmdletBinding()]
param(
  [string]$Origen = 'C:\Respaldos-Seguros\Dorella\T0',
  [string]$DestinoDir = 'C:\Respaldos-Seguros\Dorella\Entrega',
  [string]$SevenZip,
  [switch]$ModoPrueba            # solo para pruebas con datos ficticios: la contraseña sale de $env:DORELLA_7Z_TEST_PW
)
$ErrorActionPreference = 'Stop'
function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }
$BS = [string][char]92

# --- 7-Zip ------------------------------------------------------------------------------------------------------------------------
if (-not $SevenZip) { $SevenZip = @('C:\Program Files\7-Zip\7z.exe', 'C:\Program Files (x86)\7-Zip\7z.exe') | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not $SevenZip -or -not (Test-Path -LiteralPath $SevenZip)) { Fail '7-Zip no está instalado (se esperaba C:\Program Files\7-Zip\7z.exe). Instálalo y vuelve a ejecutar.' }
Write-Host ("7-Zip: {0}" -f ((& $SevenZip | Select-Object -First 2) -join ' ').Trim())

# --- Salvaguardas de origen y destino -----------------------------------------------------------------------------------------------
if (-not (Test-Path -LiteralPath $Origen -PathType Container)) { Fail "No existe el origen: $Origen" }
$Origen = (Resolve-Path -LiteralPath $Origen).Path.TrimEnd($BS)
if (-not (Test-Path -LiteralPath $DestinoDir)) { New-Item -ItemType Directory -Path $DestinoDir | Out-Null }
$DestinoDir = (Resolve-Path -LiteralPath $DestinoDir).Path.TrimEnd($BS)
if ($DestinoDir -eq $Origen -or $DestinoDir.StartsWith($Origen + $BS) -or $Origen.StartsWith($DestinoDir + $BS)) { Fail 'El destino no puede estar dentro del origen (ni al revés).' }
foreach ($ruta in $Origen, $DestinoDir) {
  for ($d = $ruta; $d; $d = Split-Path $d -Parent) { if (Test-Path (Join-Path $d '.git')) { Fail "$ruta está dentro de un repositorio git ($d)." } }
  if ($ruta -match '(?i)OneDrive|Dropbox|Google Drive|iCloudDrive') { Fail "$ruta parece una carpeta sincronizada en la nube; usa una local." }
}
$archivos = @(Get-ChildItem -LiteralPath $Origen -Recurse -Force -File)
if ($archivos.Count -eq 0) { Fail 'El origen está vacío.' }
$prohibidos = @($archivos | Where-Object { $_.Name -match '(?i)^\.env|\.pem$|\.key$|\.pfx$|id_rsa|\.part$' -or $_.Attributes -match 'ReparsePoint' })
$carpetasProh = @(Get-ChildItem -LiteralPath $Origen -Recurse -Force -Directory | Where-Object { $_.Name -in '.git', 'node_modules' -or $_.Attributes -match 'ReparsePoint' })
if ($prohibidos.Count -or $carpetasProh.Count) { Fail ("El origen contiene elementos que no deben entregarse (.env, claves, .git, enlaces, .part): " + ((($prohibidos + $carpetasProh) | ForEach-Object Name) -join ', ')) }
$bytes = ($archivos | Measure-Object Length -Sum).Sum
$libre = (Get-PSDrive -Name ($DestinoDir.Substring(0, 1))).Free
if ($libre -lt ($bytes * 2.2)) { Fail ("Espacio insuficiente: se necesitan ≈ {0:N0} MiB (el .7z + la extracción de verificación) y hay {1:N0} MiB libres." -f ($bytes * 2.2 / 1MB), ($libre / 1MB)) }
$prefijo = ($archivos | Where-Object Name -like '*-SHA256SUMS.txt' | Select-Object -First 1).Name -replace '-SHA256SUMS\.txt$', ''
if (-not $prefijo) { $prefijo = 'respaldo' }
$archivo = Join-Path $DestinoDir "$prefijo-ENTREGA.7z"
if (Test-Path -LiteralPath $archivo) { Fail "Ya existe $archivo. No se sobrescribe ni se añade a un archivo existente; elige otro destino o renómbralo." }
Write-Host ("Origen: {0} | {1} archivos | {2:N1} MiB (solo lectura)" -f $Origen, $archivos.Count, ($bytes / 1MB))
Write-Host "Salida: $archivo"
Write-Host 'Se cifrará con AES-256 y los NOMBRES de archivo también. 7-Zip te pedirá la contraseña (oculta) y su confirmación.' -ForegroundColor Cyan
if (-not $ModoPrueba) { if ((Read-Host 'Escribe EMPAQUETAR para continuar') -ne 'EMPAQUETAR') { Fail 'Cancelado.' } }

# Huellas de los originales (para la verificación posterior). Solo lectura.
$orig = @{}; foreach ($f in $archivos) { $orig[$f.FullName.Substring($Origen.Length + 1)] = @{ Len = $f.Length; Hash = (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash } }
function PwArg { if ($ModoPrueba) { "-p$($env:DORELLA_7Z_TEST_PW)" } else { '-p' } }   # '-p' sin valor: 7-Zip pide la contraseña en la consola, oculta

# --- 1. Crear ---------------------------------------------------------------------------------------------------------------------
Write-Host "`n→ 1/4 Creando el archivo cifrado…"
Push-Location -LiteralPath $Origen
try { & $SevenZip a -t7z $archivo '*' (PwArg) -mhe=on -mx=3 -ms=off '-xr!.env*' '-xr!.git' '-xr!node_modules' -bb0 | Out-Null; $code = $LASTEXITCODE } finally { Pop-Location }
if ($code -ne 0 -or -not (Test-Path -LiteralPath $archivo)) { Fail "7-Zip terminó con código $code. Si quedó un archivo parcial en $DestinoDir, revísalo y bórralo tú." }
Write-Host ("   Creado: {0:N1} MiB" -f ((Get-Item -LiteralPath $archivo).Length / 1MB))

# --- 2. ¿Están cifrados los nombres? (con una contraseña incorrecta NO debe listarse ningún nombre) -----------------------------
Write-Host '→ 2/4 Comprobando que los nombres de archivo están cifrados…'
$prueba = (& $SevenZip l $archivo -pNO-ES-LA-CLAVE-123 2>&1 | Out-String)
$filtra = $archivos | Where-Object { $prueba.Contains($_.Name) } | Select-Object -First 1
if ($filtra -or $LASTEXITCODE -eq 0) { Fail 'Con una contraseña incorrecta el archivo muestra nombres o no falla: el cifrado de cabeceras NO está activo.' }
Write-Host '   OK: sin la contraseña correcta no se ve ni un nombre.' -ForegroundColor Green

# --- 3. Extraer a una carpeta temporal PROPIA y comparar con el original ----------------------------------------------------------
Write-Host '→ 3/4 Verificando integridad: extracción temporal y comparación (nombre, tamaño, SHA-256)…'
$tmp = Join-Path $DestinoDir ('_verificacion-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
$malos = New-Object System.Collections.Generic.List[string]
try {
  New-Item -ItemType Directory -Path $tmp | Out-Null
  & $SevenZip x $archivo "-o$tmp" (PwArg) -y -bb0 | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail "La extracción de verificación falló (código $LASTEXITCODE): contraseña distinta o archivo dañado." }
  $ext = @(Get-ChildItem -LiteralPath $tmp -Recurse -Force -File)
  $extMap = @{}; foreach ($f in $ext) { $extMap[$f.FullName.Substring($tmp.Length + 1)] = $f }
  foreach ($k in $orig.Keys) {
    if (-not $extMap.ContainsKey($k)) { $malos.Add("FALTA: $k"); continue }
    if ($extMap[$k].Length -ne $orig[$k].Len) { $malos.Add("TAMAÑO: $k"); continue }
    if ((Get-FileHash -LiteralPath $extMap[$k].FullName -Algorithm SHA256).Hash -ne $orig[$k].Hash) { $malos.Add("SHA-256: $k") }
  }
  foreach ($k in $extMap.Keys) { if (-not $orig.ContainsKey($k)) { $malos.Add("SOBRA: $k") } }
  Write-Host ("   Originales: {0} | extraídos: {1} | diferencias: {2}" -f $orig.Count, $ext.Count, $malos.Count)
}
finally {
  if ($tmp -and (Split-Path $tmp -Parent) -eq $DestinoDir -and (Split-Path $tmp -Leaf) -like '_verificacion-*' -and (Test-Path -LiteralPath $tmp)) {
    Remove-Item -LiteralPath $tmp -Recurse -Force     # única eliminación del script: su propia carpeta temporal de verificación
    Write-Host '   Carpeta temporal de verificación eliminada.'
  }
}
if ($malos.Count) { $malos | Select-Object -First 10 | ForEach-Object { Write-Host "   $_" -ForegroundColor Red }; Fail 'La verificación encontró diferencias. NO entregues este archivo.' }

# --- 4. Huella del .7z para comprobar la transferencia -------------------------------------------------------------------------------
$h = (Get-FileHash -LiteralPath $archivo -Algorithm SHA256).Hash.ToLower()
$sumFile = "$archivo.sha256"
"$h  $(Split-Path $archivo -Leaf)" | Set-Content -LiteralPath $sumFile -Encoding ASCII
Write-Host '→ 4/4 Huella del archivo entregable'
Write-Host ("`nRESULTADO: ENTREGA LISTA Y VERIFICADA ({0} archivos, {1:N1} MiB → {2:N1} MiB cifrados)." -f $orig.Count, ($bytes / 1MB), ((Get-Item -LiteralPath $archivo).Length / 1MB)) -ForegroundColor Green
Write-Host "Archivo: $archivo"
Write-Host "SHA-256: $h  (guardado en $sumFile)"
Write-Host 'Recuerda: entrega la contraseña por un canal DISTINTO al del archivo, y el origen T0 no se tocó.'
exit 0
