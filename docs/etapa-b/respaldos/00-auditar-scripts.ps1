<#
.SYNOPSIS
  AUDITORÍA ESTÁTICA de los scripts de respaldo (no se conecta a nada; solo lee los archivos de esta carpeta).
  Comprueba que:
   • los SQL que se ejecutan contra producción (01, 05, 07) solo contienen SELECT (sin INSERT/UPDATE/DELETE/DDL/COPY/funciones con efectos);
   • 02 solo usa pg_dump y psql de solo lectura (el servidor lo refuerza con default_transaction_read_only = on), sin pg_restore ni docker exec;
   • 03 no usa ninguna conexión;
   • 04 (la ÚNICA restauración) no tiene parámetros de conexión remota, solo opera dentro de su contenedor local y publica el puerto en 127.0.0.1.
  Ejecútalo antes de usar los scripts con producción: todo debe salir PASS.
#>
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$ok = $true
function Check($name, $cond, $detail = '') { if ($cond) { Write-Host ("PASS  {0}  {1}" -f $name, $detail) -ForegroundColor Green } else { Write-Host ("FALLA {0}  {1}" -f $name, $detail) -ForegroundColor Red; $script:ok = $false } }
function Strip-Sql([string]$t) { $t = [regex]::Replace($t, '/\*.*?\*/', '', 'Singleline'); (($t -split "`n") | ForEach-Object { $_ -replace '--.*$', '' }) -join "`n" }
function Strip-Ps([string]$t) { $t = [regex]::Replace($t, '<#.*?#>', '', 'Singleline'); (($t -split "`n") | ForEach-Object { $_ -replace '(^|\s)#.*$', '' }) -join "`n" }

# --- 1. SQL que se ejecutan contra producción: solo lectura -----------------------------------------------------------
$write = '\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|VACUUM|REINDEX|CLUSTER|COMMENT|LOCK|NOTIFY|LISTEN|COPY|CALL|EXECUTE|MERGE|REFRESH|IMPORT|PREPARE|DISCARD|RESET)\b|\bDO\s+\$|\b(set_config|pg_terminate_backend|pg_cancel_backend|pg_reload_conf|nextval|setval|lo_import|lo_export|pg_switch_wal|pg_create_restore_point|dblink|pg_read_file|pg_ls_dir)\s*\('
foreach ($f in '01-preflight-solo-lectura.sql', '05-manifiesto.sql', '07-delta-pedidos-pagos.sql') {
  $raw = Get-Content -Raw (Join-Path $dir $f); $code = Strip-Sql $raw
  $hits = [regex]::Matches($code, $write, 'IgnoreCase') | ForEach-Object { $_.Value } | Select-Object -Unique
  Check "${f}: sin sentencias de escritura ni funciones con efectos" (-not $hits) ($hits -join ', ')
  $meta = [regex]::Matches($code, '(?m)^\s*\\([a-zA-Z_]+)') | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique
  $bad = $meta | Where-Object { $_ -notin 'echo', 'o', 'pset' }
  Check "${f}: solo metacomandos psql inocuos (\echo, \o, \pset)" (-not $bad) ($bad -join ', ')
  $sinMeta = [regex]::Replace($code, '(?m)^\s*\\.*$', '')   # quita las líneas de metacomandos de psql (\echo, \o, \pset)
  $stmts = ($sinMeta -split ';' | Where-Object { $_.Trim() })
  $nonSel = $stmts | Where-Object { $_.Trim() -notmatch '^(SELECT|WITH)\b' }
  Check "${f}: toda sentencia empieza por SELECT/WITH" (-not $nonSel) ("$($stmts.Count) sentencias")
}

# --- 2. 02-backup-t0.ps1: solo pg_dump y psql de solo lectura ----------------------------------------------------------
$b = Strip-Ps (Get-Content -Raw (Join-Path $dir '02-backup-t0.ps1'))
Check '02: no usa pg_restore' ($b -notmatch 'pg_restore')
Check '02: no usa docker exec (no entra a ningún contenedor)' ($b -notmatch 'docker\s+exec|&\s*docker\s+exec')
Check '02: sin sentencias SQL de escritura' ($b -notmatch '(?i)\b(INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+(TABLE|SCHEMA|DATABASE|ROLE)|CREATE\s+(TABLE|ROLE|DATABASE|SCHEMA)|ALTER\s+(TABLE|ROLE|SYSTEM)|TRUNCATE|GRANT\s|REVOKE\s)')
$psqlLines = ($b -split "`n") | Where-Object { $_ -match "@\('psql'\)|\bpsql\b @conn" -and $_ -notmatch '^\s*function' }
$sinRO = $psqlLines | Where-Object { $_ -notmatch 'default_transaction_read_only' -and $_ -notmatch 'SHOW server_version' }
Check '02: toda invocación de psql fuerza default_transaction_read_only = on (o es SHOW server_version)' (-not $sinRO -and $psqlLines.Count -ge 3) "$($psqlLines.Count) invocaciones"
$fArgs = [regex]::Matches($b, "'-f',\s*'([^']+)'") | ForEach-Object { $_.Groups[1].Value } | Select-Object -Unique
Check '02: el único SQL que ejecuta es 05-manifiesto.sql' (($fArgs | Where-Object { $_ -ne '/sql/05-manifiesto.sql' }).Count -eq 0) ($fArgs -join ', ')
Check '02: rechaza el puerto 6543 (pooler transaccional)' ($b -match '6543')
Check '02: exige escribir LEER antes de conectarse a un destino real' ($b -match "'LEER'")
Check '02: se niega a escribir dentro de un repositorio git' ($b -match "\.git")
Check '02: la contraseña no va en argumentos (se pasa por variable de entorno del contenedor)' ($b -match "'-e', 'PGPASSWORD'" -and $b -notmatch '-W\b|--password\b|postgresql://')

# --- 3. 03-verificar-respaldo.ps1: sin conexiones -----------------------------------------------------------------------
$v = Strip-Ps (Get-Content -Raw (Join-Path $dir '03-verificar-respaldo.ps1'))
Check '03: no usa psql ni parámetros de conexión (solo lee archivos locales y pg_restore --list)' ($v -notmatch '\bpsql\b|\s-h\s|PGPASSWORD|supabase')

# --- 4. 04-ensayo-restauracion.ps1: única restauración, solo local ------------------------------------------------------
$raw4 = Get-Content -Raw (Join-Path $dir '04-ensayo-restauracion.ps1')
$r = Strip-Ps $raw4
$paramBlock = [regex]::Match($raw4, '(?s)\[CmdletBinding\(\)\]\s*param\((.*?)\)\s*\$ErrorActionPreference').Groups[1].Value
Check '04: sin parámetros de conexión remota (host, usuario, contraseña, URL)' ($paramBlock -notmatch '(?i)PgHost|\bHost\b|Password|Contrase|ConnectionString|\bUrl\b|User\b|Usuario')
Check '04: no lee variables de conexión (DATABASE_URL, DIRECT_URL, PGHOST, PGPASSWORD)' ($r -notmatch 'DATABASE_URL|DIRECT_URL|PGHOST|PGPASSWORD|supabase|pooler')
Check '04: ningún psql/pg_restore recibe -h (siempre dentro de su contenedor)' ($r -notmatch '\s-h\s')
$lines = ($r -split "`n") | Where-Object { $_ -match 'pg_restore|\bpsql\b' -and $_ -notmatch '^\s*(function|Write-Host|Check)\b' }   # solo líneas que EJECUTAN (no textos informativos)
$fuera = $lines | Where-Object { $_ -notmatch 'docker\s+exec|\$psql|D @psql|& docker exec|exec -i' }
Check '04: pg_restore y psql solo se invocan con «docker exec» dentro del contenedor local' (-not $fuera) ($fuera -join ' | ')
Check '04: el puerto se publica únicamente en 127.0.0.1' ($r -match '127\.0\.0\.1:\$\{Port\}:5432' -and $r -notmatch '0\.0\.0\.0')
Check '04: verifica en ejecución que el contenedor esté ligado a 127.0.0.1' ($r -match 'docker port' -and $r -match "\^127")
Check '04: restauración estricta (--exit-on-error) y sin filtrar errores' ($r -match '--exit-on-error' -and $r -notmatch "(?i)benign|notmatch 'schema" )
Check '04: elimina el contenedor al terminar (datos personales)' ($r -match 'docker rm -f')
# --- 5. Ningún otro script de esta carpeta restaura ---------------------------------------------------------------------
$otros = Get-ChildItem $dir -Filter '*.ps1' | Where-Object { $_.Name -notin '04-ensayo-restauracion.ps1', '00-auditar-scripts.ps1' } | Where-Object { (Strip-Ps (Get-Content -Raw $_.FullName)) -match 'pg_restore\s+(-|/)|pg_restore\b.*-d\b' -and $_.Name -ne '03-verificar-respaldo.ps1' }
Check 'solo 04 puede restaurar (ningún otro script ejecuta pg_restore contra una base)' (-not $otros) (($otros | ForEach-Object Name) -join ', ')

# --- 6. 08-descargar-storage-publico.ps1: solo GET anónimo, sin credenciales, sin borrados ------------------------------
$d8 = Strip-Ps (Get-Content -Raw (Join-Path $dir '08-descargar-storage-publico.ps1'))
Check '08: solo peticiones GET (sin PUT/POST/DELETE/PATCH/SendAsync/Invoke-RestMethod/Invoke-WebRequest)' ($d8 -match 'GetAsync' -and $d8 -notmatch '(?i)PutAsync|PostAsync|DeleteAsync|PatchAsync|SendAsync|Invoke-RestMethod|Invoke-WebRequest|-Method\s')
Check '08: sin credenciales (no usa claves, tokens, Authorization, service_role, S3, psql ni rclone)' ($d8 -notmatch '(?i)Authorization|Bearer|apikey|service_role|SECRET|ACCESS_KEY|PGPASSWORD|\bpsql\b|rclone|Read-Host\s+.*-AsSecureString')
Check '08: no borra nada (sin Remove-*, del, rd, rmdir, Delete, Clear-Content)' ($d8 -notmatch '(?im)Remove-\w+|\.Delete\(|Clear-Content|^\s*(del|rd|rmdir|rm|erase)\s')
Check '08: solo admite https://<ref>.supabase.co (o 127.0.0.1 con -LocalTest)' ($d8 -match 'supabase\\\.co' -and $d8 -match '127\\\.0\\\.0\\\.1')
Check '08: exige LEER y se niega a escribir dentro de un repositorio git' ($d8 -match "'LEER'" -and $d8 -match "\.git")
Check '08: rechaza rutas que salgan de la carpeta de destino' ($d8 -match [regex]::Escape('\.\.') -and $d8 -match 'StartsWith\(\$OutDir')

# --- 7. 09-empaquetar-entrega.ps1: copia cifrada local; sin red, sin tocar el origen, sin contraseña en argumentos ------------
$d9 = Strip-Ps (Get-Content -Raw (Join-Path $dir '09-empaquetar-entrega.ps1'))
Check '09: sin acceso a red (no usa Invoke-WebRequest/RestMethod, HttpClient, curl, scp, ftp, Send-MailMessage, rclone)' ($d9 -notmatch '(?i)Invoke-WebRequest|Invoke-RestMethod|HttpClient|\bcurl\b|\bscp\b|\bftp\b|Send-MailMessage|rclone|\bnet\s+use\b|https?://')
Check '09: no usa opciones que borran o mueven el origen de 7-Zip (-sdel, -sdel, rn, d)' ($d9 -notmatch '(?i)-sdel|\s(rn|d|u)\s+\$archivo')
Check '09: la ÚNICA eliminación es la carpeta temporal propia (_verificacion-*) bajo el destino' (([regex]::Matches($d9, 'Remove-Item')).Count -eq 1 -and $d9 -match "Remove-Item -LiteralPath \`$tmp" -and $d9 -match "_verificacion-")
Check '09: no mueve ni renombra archivos' ($d9 -notmatch '(?i)\b(Move|Rename|Copy)-Item')
Check '09: la contraseña real la pide 7-Zip (-p sin valor); solo -ModoPrueba usa variable de entorno' ($d9 -match "else \{ '-p' \}" -and $d9 -notmatch 'Read-Host.*AsSecureString|ConvertFrom-SecureString|-p\$\(?\$(?!env:DORELLA_7Z_TEST_PW)')
Check '09: cifra nombres de archivo (-mhe=on) y comprueba que no se filtran' ($d9 -match '-mhe=on' -and $d9 -match 'NO-ES-LA-CLAVE')
Check '09: se niega a sobrescribir/añadir a un .7z existente y al destino dentro del origen o de un repo git' ($d9 -match 'Ya existe' -and $d9 -match 'dentro del origen' -and $d9 -match "\.git")
Check '09: rechaza .env, claves, .git y enlaces en el origen' ($d9 -match '\^\\\.env' -and $d9 -match 'ReparsePoint')

Write-Host ''
if ($ok) { Write-Host 'AUDITORÍA: TODO PASS. Los scripts no escriben en Supabase y la restauración solo puede ocurrir en Docker local.' -ForegroundColor Green; exit 0 }
else { Write-Host 'AUDITORÍA: HAY FALLAS. No uses los scripts con producción hasta corregirlas.' -ForegroundColor Red; exit 2 }
