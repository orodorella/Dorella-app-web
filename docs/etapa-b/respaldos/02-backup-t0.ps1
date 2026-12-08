<#
.SYNOPSIS
  Respaldo LÓGICO de la base (pg_dump). SOLO LEE de la base: no escribe, no crea objetos, no cambia nada en el servidor.
  Escribe archivos SOLO en -OutDir (local). La contraseña se pide por consola (no se guarda ni se muestra) y se pasa al contenedor
  como variable de entorno (no aparece en ninguna línea de comandos).
.EXAMPLE (producción — la ejecutas TÚ, con el «Session pooler» o la conexión directa del panel de Supabase)
  .\02-backup-t0.ps1 -PgHost aws-0-REGION.pooler.supabase.com -Port 5432 -User postgres.REFPROYECTO -OutDir E:\respaldos\T0 -IncluirAuth -IncluirStorageMeta
.EXAMPLE (prueba local con la base sintética; no toca producción)
  $env:DORELLA_PGPASSWORD='local-ficticia-no-es-secreto'; .\02-backup-t0.ps1 -PgHost host.docker.internal -Port 55461 -User dorella_local -Base dorella_integ_dev -OutDir C:\...\prueba -LocalTest
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][string]$PgHost,
  [int]$Port = 5432,
  [Parameter(Mandatory)][string]$User,
  [string]$Base = 'postgres',
  [string]$OutDir,                        # obligatorio salvo con -SoloProbarConexion
  [string]$PgImage = 'postgres:17',      # el cliente pg_dump debe ser de la MISMA versión mayor que el servidor, o superior
  [switch]$IncluirAuth,                   # datos de auth.users / auth.identities (contienen correos: PII)
  [switch]$IncluirStorageMeta,            # filas de storage.buckets / storage.objects (solo metadatos; NO los archivos)
  [switch]$LocalTest,                     # permite pruebas contra una base local y omite la confirmación de producción
  [switch]$PasswordCodificadaEnUrl,       # la contraseña se copió de una URL (DIRECT_URL): decodifica %40, %23, etc. antes de usarla
  [switch]$SoloProbarConexion,            # SOLO diagnóstico + UNA consulta de solo lectura (SELECT current_user…); no respalda nada
  [ValidatePattern('^T[0-9]+$')][string]$Etiqueta = 'T0'   # T0 (etapa A), T2 (etapa B): nombre de los archivos; no cambia nada más
)
$ErrorActionPreference = 'Stop'
function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

# --- Salvaguardas ---------------------------------------------------------------------------------------------------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail 'Docker no está disponible (se usa para ejecutar pg_dump sin instalar nada).' }
if (-not $SoloProbarConexion) {
  if (-not $OutDir) { Fail 'Falta -OutDir (carpeta de salida dentro de un volumen cifrado).' }
  if (-not (Test-Path -LiteralPath $OutDir -PathType Container)) { Fail "La carpeta de salida no existe: $OutDir (créala dentro de un volumen cifrado)." }
  $OutDir = (Resolve-Path -LiteralPath $OutDir).Path
  for ($d = $OutDir; $d; $d = Split-Path $d -Parent) { if (Test-Path (Join-Path $d '.git')) { Fail "La carpeta de salida está dentro de un repositorio git ($d). Los respaldos contienen datos personales: usa otra ubicación." } }
}
if (-not $LocalTest -and $Port -eq 6543) { Fail 'El puerto 6543 es el pooler en modo transacción: no sirve para pg_dump. Usa «Session pooler» (5432) o la conexión directa.' }
$sqlDir = $PSScriptRoot
if (-not (Test-Path (Join-Path $sqlDir '05-manifiesto.sql'))) { Fail 'Falta 05-manifiesto.sql junto a este script.' }

if (-not $LocalTest) {
  Write-Host "`nDESTINO: ${PgHost}:${Port}  usuario=$User  base=$Base" -ForegroundColor Yellow
  Write-Host $(if ($SoloProbarConexion) { 'MODO PRUEBA: una sola consulta de solo lectura; no se respalda ni se escribe nada.' } else { "Este script SOLO LEE de la base (pg_dump + SELECT). Escribe archivos únicamente en: $OutDir" })
  if ((Read-Host 'Escribe LEER para continuar') -ne 'LEER') { Fail 'Cancelado.' }
}

# --- Contraseña: por consola o por variable de entorno solo en pruebas locales; nunca en argumentos ------------------
$plain = $null
if ($LocalTest -and $env:DORELLA_PGPASSWORD) { $plain = $env:DORELLA_PGPASSWORD }
else {
  $sec = Read-Host 'Contraseña de la base (no se mostrará ni se guardará)' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}
if ([string]::IsNullOrEmpty($plain)) { Fail 'Contraseña vacía.' }

# --- Diagnóstico SIN revelar la contraseña (solo longitudes y tipos de carácter) --------------------------------------
$pctCount = ([regex]::Matches($plain, '%[0-9A-Fa-f]{2}')).Count
if ($PasswordCodificadaEnUrl) {
  $decoded = [uri]::UnescapeDataString($plain)
  Write-Host ("Decodificación URL aplicada: {0} secuencia(s) %XX; la longitud pasa de {1} a {2} caracteres." -f $pctCount, $plain.Length, $decoded.Length) -ForegroundColor Cyan
  $plain = $decoded
}
$espIni = $plain -match '^\s'; $espFin = $plain -match '\s$'
$raros = @($plain.ToCharArray() | Where-Object { [int]$_ -lt 33 -or [int]$_ -gt 126 }).Count
Write-Host ("Contraseña recibida: {0} caracteres | espacios al inicio: {1} | espacios al final: {2} | caracteres no imprimibles/no ASCII/espacios: {3} | secuencias %XX (URL): {4}" -f $plain.Length, $(if ($espIni) { 'SÍ' } else { 'no' }), $(if ($espFin) { 'SÍ' } else { 'no' }), $raros, $(if ($PasswordCodificadaEnUrl) { 0 } else { $pctCount })) -ForegroundColor DarkGray
if ($espIni -or $espFin) { Write-Host 'AVISO: la contraseña tiene espacios al inicio o al final (¿se copió de más al pegar?).' -ForegroundColor Yellow }
if (-not $PasswordCodificadaEnUrl -and $pctCount -gt 0) { Write-Host 'AVISO: contiene secuencias tipo %40 / %23: es típico de una contraseña copiada de una URL (DIRECT_URL). Si la conexión falla, repite con -PasswordCodificadaEnUrl.' -ForegroundColor Yellow }
if (-not $LocalTest) {
  if ($User -notmatch '^postgres\.[a-z0-9]{20}$') { Write-Host "AVISO: el usuario del Session pooler suele tener la forma postgres.<ref de 20 caracteres> (recibido: '$User')." -ForegroundColor Yellow }
  if ($PgHost -notmatch 'pooler\.supabase\.com$' -and $PgHost -notmatch '^db\.[a-z0-9]+\.supabase\.co$') { Write-Host "AVISO: el host no parece de Supabase (recibido: '$PgHost')." -ForegroundColor Yellow }
}

$stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmZ')
$prefix = "dorella-$Etiqueta-$stamp"
$log = if ($OutDir) { Join-Path $OutDir "$prefix-pg_dump.log" } else { $null }
$env:PGPASSWORD = $plain
$env:PGSSLMODE = $(if ($LocalTest) { 'prefer' } else { 'require' })
$plain = $null
$conn = @('-h', $PgHost, '-p', "$Port", '-U', $User, '-d', $Base)
$dk = if ($SoloProbarConexion) { @('run', '--rm', '-e', 'PGPASSWORD', '-e', 'PGSSLMODE', $PgImage) } else { @('run', '--rm', '-e', 'PGPASSWORD', '-e', 'PGSSLMODE', '-v', "${OutDir}:/out", '-v', "${sqlDir}:/sql:ro", $PgImage) }

$omitidos = New-Object System.Collections.Generic.List[string]
function Run-Tool([string[]]$tool, [string]$what, [string]$optionalFile = '') {
  Write-Host "→ $what"
  & docker @dk @tool *>> $log
  if ($LASTEXITCODE -ne 0) {
    if ($optionalFile) {
      # Paso OPCIONAL (auth / metadatos de storage): un fallo de permisos no invalida el respaldo principal.
      Remove-Item -LiteralPath (Join-Path $OutDir $optionalFile) -ErrorAction SilentlyContinue
      Write-Host "   OMITIDO: $what falló (código $LASTEXITCODE); se continúa sin él. Detalle en $log" -ForegroundColor Yellow
      $script:omitidos.Add($what)
      return
    }
    Fail "$what falló (código $LASTEXITCODE). Detalle en $log (no contiene la contraseña)."
  }
}

function Hint-Conexion([string]$msg) {
  if ($msg -match 'password authentication failed') {
    Write-Host @'

POSIBLES CAUSAS (de más a menos probable). El usuario SÍ llegó completo si el servidor lo reconoció y rechazó solo la clave:
  1. La contraseña se copió de DIRECT_URL/DATABASE_URL y está CODIFICADA en URL (%40 en vez de @, %23 en vez de #…) → repite con -PasswordCodificadaEnUrl.
  2. La contraseña es otra (vieja/rotada) o es de otro rol: debe ser la contraseña del rol `postgres` del proyecto.
  3. Se pegó con espacios o saltos de línea de más (el diagnóstico de arriba avisa de espacios al inicio/final).
  4. El terminal no pegó bien en el aviso oculto (prueba con clic derecho para pegar, o compara la longitud con la esperada).
NO hagas más de 2 intentos seguidos (Supabase puede bloquear temporalmente la IP tras muchos fallos). NO reinicies la contraseña en Supabase: rompería la API.
'@ -ForegroundColor Yellow
  } elseif ($msg -match 'Tenant or user not found') {
    Write-Host "`nEl pooler no reconoce el usuario: debe ser postgres.<ref-del-proyecto> (con el punto y la referencia), y el host el del Session pooler de TU región/proyecto." -ForegroundColor Yellow
  } elseif ($msg -match 'SSL|ssl') {
    Write-Host "`nProblema de SSL: confirma que usas el host del pooler de Supabase (el servidor exige SSL) y reintenta." -ForegroundColor Yellow
  } elseif ($msg -match 'could not translate host|timeout|timed out|Connection refused|No route') {
    Write-Host "`nProblema de red/host: revisa el nombre del host (Session pooler), tu conexión y que el puerto sea 5432." -ForegroundColor Yellow
  }
}

try {
  if ($SoloProbarConexion) {
    Write-Host '→ Prueba de conexión (UNA consulta de solo lectura; no se respalda nada)'
    $probe = (& docker @dk psql @conn -X -q -A -t -F '|' -c 'SET default_transaction_read_only = on' -c "SELECT current_user, current_database(), current_setting('server_version'), (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user)" 2>&1 | Out-String).Trim()
    $probeCode = $LASTEXITCODE
    Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue; Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue
    if ($probeCode -ne 0) { Write-Host "RESULTADO: CONEXIÓN FALLIDA → $probe" -ForegroundColor Red; Hint-Conexion $probe; exit 1 }
    $f = $probe -split '\|'
    Write-Host ("RESULTADO: CONEXIÓN CORRECTA → usuario de sesión={0} | base={1} | PostgreSQL {2} | bypassrls={3}" -f $f[0], $f[1], $f[2], $f[3]) -ForegroundColor Green
    exit 0
  }
  # Versiones (el cliente no puede ser más antiguo que el servidor)
  $serverVer = (& docker @dk psql @conn -X -A -t -c 'SHOW server_version' 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -ne 0) { Hint-Conexion $serverVer; Fail "No se pudo conectar: $serverVer" }
  $clientVer = (& docker @dk pg_dump --version 2>&1 | Out-String).Trim()
  Write-Host "Servidor: $serverVer | Cliente: $clientVer"
  $sMajor = [int]($serverVer -split '[ .]')[0]; $cMajor = [int](($clientVer -replace '^[^0-9]*', '') -split '[ .]')[0]
  if ($cMajor -lt $sMajor) { Fail "pg_dump ${cMajor} es más antiguo que el servidor ${sMajor}: usa -PgImage postgres:${sMajor} (o superior)." }

  # Manifiesto ANTES (solo SELECT)
  # `SET default_transaction_read_only = on` lo hace cumplir el SERVIDOR: cualquier escritura en esa sesión fallaría.
  Run-Tool (@('psql') + $conn + @('-X', '-q', '-A', '-t', '-F', '|', '-c', 'SET default_transaction_read_only = on', '-f', '/sql/05-manifiesto.sql', '-o', "/out/$prefix-manifiesto-antes.txt")) 'Manifiesto de conteos (antes)'

  # 1) Completo, formato custom. Conserva dueños y privilegios (se decide al restaurar con --no-owner/--no-privileges).
  Run-Tool (@('pg_dump') + $conn + @('--format=custom', '--schema=public', '--lock-wait-timeout=30000', '--verbose', '-f', "/out/$prefix-public.dump")) 'Respaldo completo del esquema public (.dump)'
  # 2) Solo estructura en SQL plano (legible y comparable)
  Run-Tool (@('pg_dump') + $conn + @('--schema-only', '--schema=public', '--lock-wait-timeout=30000', '-f', "/out/$prefix-estructura.sql")) 'Estructura (SQL)'
  # 3) Tablas críticas en archivo aparte (restauración selectiva rápida)
  $crit = @('users', 'refresh_tokens', 'password_reset_tokens', 'audit_log', 'orders', 'order_items', 'payment_attempts', 'inventory_reservations', 'inventory_lots', 'inventory_movements', 'products', 'categories', 'app_settings', '_prisma_migrations')
  $tflags = @(); foreach ($t in $crit) { $tflags += @('--table', "public.$t") }
  Run-Tool (@('pg_dump') + $conn + @('--format=custom', '--data-only', '--lock-wait-timeout=30000') + $tflags + @('-f', "/out/$prefix-criticas.dump")) 'Tablas críticas (datos)'
  # 4) Opcionales
  if ($IncluirAuth) { Run-Tool (@('pg_dump') + $conn + @('--data-only', '--table', 'auth.users', '--table', 'auth.identities', '-f', "/out/$prefix-auth.sql")) 'Datos de Supabase Auth: auth.users y auth.identities (contienen correos)' "$prefix-auth.sql" }
  if ($IncluirStorageMeta) { Run-Tool (@('pg_dump') + $conn + @('--data-only', '--table', 'storage.buckets', '--table', 'storage.objects', '-f', "/out/$prefix-storage-meta.sql")) 'Storage: SOLO METADATOS (filas de buckets/objetos; los ARCHIVOS no se respaldan aquí)' "$prefix-storage-meta.sql" }

  # Manifiesto DESPUÉS
  Run-Tool (@('psql') + $conn + @('-X', '-q', '-A', '-t', '-F', '|', '-c', 'SET default_transaction_read_only = on', '-f', '/sql/05-manifiesto.sql', '-o', "/out/$prefix-manifiesto-despues.txt")) 'Manifiesto de conteos (después)'
}
finally { Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue; Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue }

# --- Huellas y ficha (sin contraseña) -------------------------------------------------------------------------------
$files = Get-ChildItem -LiteralPath $OutDir -File | Where-Object { $_.Name -like "$prefix-*" -and $_.Name -notlike '*SHA256SUMS*' }
$sums = $files | ForEach-Object { $h = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower(); "$h  $($_.Name)" }
Set-Content -LiteralPath (Join-Path $OutDir "$prefix-SHA256SUMS.txt") -Value $sums -Encoding ASCII
@(
  "Respaldo lógico D'orella — generado (UTC): $stamp",
  "Origen: ${PgHost}:${Port}  usuario=$User  base=$Base  (sin contraseña)",
  "Servidor: $serverVer | Cliente: $clientVer | Imagen: $PgImage",
  'Contiene datos personales (correos, teléfonos, direcciones, hashes de contraseña). Mantener cifrado. No subir a repositorios ni nubes sin cifrar.',
  'ALCANCE: esquema public COMPLETO (estructura+datos+permisos+RLS); auth: SOLO los datos de auth.users/auth.identities (si se incluyó); storage: SOLO metadatos (filas), NO los archivos.',
  'LOS ARCHIVOS REALES DE STORAGE (bucket products) NO ESTÁN EN ESTE RESPALDO: se copian aparte (guía §8).',
  $(if ($omitidos.Count) { 'PASOS OMITIDOS: ' + ($omitidos -join '; ') } else { 'Pasos opcionales: ninguno omitido.' }),
  'Verificar: 03-verificar-respaldo.ps1 · Ensayar: 04-ensayo-restauracion.ps1'
) | Set-Content -LiteralPath (Join-Path $OutDir "$prefix-LEEME.txt") -Encoding UTF8
Write-Host "`nRespaldo terminado. Archivos ($($files.Count)) en $OutDir con prefijo $prefix" -ForegroundColor Green
$files | ForEach-Object { '{0,12:N0} bytes  {1}' -f $_.Length, $_.Name }
if ($omitidos.Count) { Write-Host "`nOMITIDO (opcional): $($omitidos -join '; ')" -ForegroundColor Yellow }
Write-Host "`nRECUERDA: este respaldo cubre la BASE DE DATOS. Los archivos de Storage (bucket products) NO están incluidos: haz el paso de Storage de la guía (§8)." -ForegroundColor Yellow
