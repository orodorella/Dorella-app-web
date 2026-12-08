<#
.SYNOPSIS
  Ensayo de restauración en una base AISLADA y LOCAL: contenedor Docker propio, publicado SOLO en 127.0.0.1, contraseña aleatoria.
  Este script NO tiene parámetros de conexión remota y NO se conecta a ninguna base de producción: todo se ejecuta con
  `docker run/exec` dentro de su propio contenedor. Restaura el .dump de forma ESTRICTA (--exit-on-error: cualquier error de
  pg_restore aborta y falla el ensayo; no se filtra ni se ignora nada), compara el manifiesto y comprueba los índices trigram.
  Al terminar elimina el contenedor (los datos restaurados contienen datos personales) salvo que uses -NoLimpiar.

  Distribución de extensiones de PRODUCCIÓN (confirmada en el pre-vuelo): pg_trgm en «public», pgcrypto en «extensions».
#>
[CmdletBinding()]
param([Parameter(Mandatory)][string]$OutDir, [string]$Prefijo, [string]$PgImage = 'postgres:17', [int]$Port = 55499, [string]$Contenedor = 'dorella-restore-test',
      [string]$EsquemaPgTrgm = 'public', [string]$EsquemaPgcrypto = 'extensions', [switch]$NoLimpiar)
$ErrorActionPreference = 'Stop'
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path
if (-not $Prefijo) { $Prefijo = (Get-ChildItem $OutDir -Filter '*-SHA256SUMS.txt' | Sort-Object Name | Select-Object -Last 1).Name -replace '-SHA256SUMS\.txt$', '' }
$sql = Join-Path $PSScriptRoot '05-manifiesto.sql'
$dumpName = "$Prefijo-public.dump"
$ok = $true
function Check($name, $cond, $detail) { if ($cond) { Write-Host ("PASS  {0}  {1}" -f $name, $detail) -ForegroundColor Green } else { Write-Host ("FALLA {0}  {1}" -f $name, $detail) -ForegroundColor Red; $script:ok = $false } }
function D { & docker @args; if ($LASTEXITCODE -ne 0) { throw "docker $($args[0]) falló ($LASTEXITCODE)" } }
function Q([string]$sqlText) { (& docker exec $Contenedor psql -U postgres -d restaurada -X -A -t -c $sqlText 2>&1 | Out-String).Trim() }
foreach ($e in @($EsquemaPgTrgm, $EsquemaPgcrypto)) { if ($e -notmatch '^[a-z_][a-z0-9_]*$') { throw "Nombre de esquema no válido: $e" } }
if (-not (Test-Path (Join-Path $OutDir $dumpName))) { throw "No se encuentra $dumpName." }

# Solo se reutiliza un contenedor nuestro (etiqueta); nunca se toca otro.
$existente = (& docker ps -a --filter "name=^/$Contenedor$" --format '{{.Label "dorella-restore-rehearsal"}}' 2>$null | Out-String).Trim()
if ($existente -eq '1') { D rm -f $Contenedor | Out-Null } elseif ($existente -ne '') { throw "Ya existe un contenedor «$Contenedor» que no es de este ensayo." }
$pw = [guid]::NewGuid().ToString('N')                     # contraseña aleatoria y efímera, nunca se imprime
try {
  Write-Host '→ Creando base aislada local (127.0.0.1 únicamente)…'
  D run -d --name $Contenedor --label dorella-restore-rehearsal=1 -e "POSTGRES_PASSWORD=$pw" -p "127.0.0.1:${Port}:5432" -v "${OutDir}:/respaldos:ro" $PgImage | Out-Null
  # Garantía de aislamiento: el puerto publicado debe estar ligado a 127.0.0.1 (no accesible desde la red).
  $bind = (& docker port $Contenedor 5432/tcp | Out-String).Trim()
  Check 'base de ensayo accesible SOLO desde 127.0.0.1' ($bind -match '^127\.0\.0\.1:' -and $bind -notmatch '0\.0\.0\.0') $bind
  if (-not $ok) { throw 'El contenedor no quedó ligado a 127.0.0.1.' }
  for ($i = 0; $i -lt 60; $i++) { & docker exec $Contenedor pg_isready -U postgres 2>$null | Out-Null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep 1 }
  Start-Sleep 2
  $psql = @('exec', '-i', $Contenedor, 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1')
  D @psql -c 'CREATE ROLE anon NOLOGIN' -c 'CREATE ROLE authenticated NOLOGIN' -c 'CREATE ROLE service_role NOLOGIN' -c 'CREATE DATABASE restaurada'
  # Cada extensión en SU esquema, como en producción. «public» ya existe; los demás se crean.
  foreach ($par in @(@('pg_trgm', $EsquemaPgTrgm), @('pgcrypto', $EsquemaPgcrypto))) {
    if ($par[1] -ne 'public') { D @psql -d restaurada -c "CREATE SCHEMA IF NOT EXISTS $($par[1])" }
    D @psql -d restaurada -c "CREATE EXTENSION $($par[0]) SCHEMA $($par[1])"
  }
  # El dump trae «CREATE SCHEMA public»; la base nueva ya la tiene (con pg_trgm dentro). En lugar de IGNORAR el error, la entrada se excluye
  # de forma EXPLÍCITA de la lista de restauración (-L). Todo lo demás se restaura sin tolerancia a errores.
  Write-Host '→ Restaurando (pg_restore --exit-on-error --no-owner --no-privileges; sin errores tolerados)…'
  $lista = (& docker exec $Contenedor sh -c "pg_restore -l /respaldos/$dumpName | grep -v -E '^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public ' > /tmp/lista.txt; wc -l < /tmp/lista.txt; pg_restore -l /respaldos/$dumpName | wc -l" 2>&1 | Out-String).Trim() -split '\s+'
  $excluidas = [int]$lista[1] - [int]$lista[0]
  Check 'única entrada excluida de la lista: «SCHEMA - public»' ($excluidas -eq 1) "$excluidas entrada(s) excluida(s)"
  $out = & docker exec $Contenedor pg_restore -U postgres -d restaurada -L /tmp/lista.txt --exit-on-error --no-owner --no-privileges "/respaldos/$dumpName" 2>&1 | Out-String
  $code = $LASTEXITCODE
  Check 'pg_restore terminó con código 0 y sin errores' ($code -eq 0 -and $out -notmatch 'error') ($(if ($out.Trim()) { 'salida: ' + (($out.Trim() -split "`n" | Select-Object -First 3) -join ' | ') } else { 'sin mensajes' }))
  if ($code -ne 0) { ($out -split "`n" | Select-Object -First 10) | ForEach-Object { Write-Host "   $_" } }

  # Extensiones en el esquema esperado y tablas restauradas
  $ext = Q "SELECT string_agg(extname || '@' || extnamespace::regnamespace, ',' ORDER BY extname) FROM pg_extension WHERE extname IN ('pg_trgm','pgcrypto')"
  Check 'extensiones en sus esquemas (como producción)' ($ext -eq "pg_trgm@$EsquemaPgTrgm,pgcrypto@$EsquemaPgcrypto") $ext
  # Índices trigram: existen Y usan la clase de operador de pg_trgm del esquema esperado
  $idx = Q "SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_opclass o ON o.oid = ANY(i.indclass::oid[]) JOIN pg_class t ON t.oid = i.indrelid WHERE t.relname = 'products' AND c.relname IN ('products_nombre_trgm_idx','products_sku_trgm_idx') AND o.opcname = 'gin_trgm_ops' AND o.opcnamespace = '$EsquemaPgTrgm'::regnamespace"
  Check 'índices trigram de products restaurados (usan gin_trgm_ops)' ($idx -eq '2') "$idx/2"
  $sim = Q "SELECT $EsquemaPgTrgm.similarity('anillo','anillos') > 0.5"
  Check 'pg_trgm funciona (similarity)' ($sim -eq 't') ''
  $buscar = Q "SELECT count(*) >= 0 FROM public.products WHERE nombre ILIKE '%pieza%'"
  Check 'búsqueda sobre products ejecutable' ($buscar -eq 't') ''

  # Manifiesto de la base restaurada (mismo SQL de solo lectura) y comparación con antes/después
  $rest = Get-Content -Raw $sql | & docker exec -i $Contenedor psql -U postgres -d restaurada -X -q -A -t -F '|' 2>&1
  function Parse($lines) { $h = @{}; foreach ($l in $lines) { if ($l -match '^([^|]+)\|(.*)$') { $h[$Matches[1]] = $Matches[2] } }; $h }
  $antes = Parse (Get-Content (Join-Path $OutDir "$Prefijo-manifiesto-antes.txt"))
  $desp = Parse (Get-Content (Join-Path $OutDir "$Prefijo-manifiesto-despues.txt"))
  $r = Parse $rest
  Write-Host '→ Comparando conteos (restaurada debe estar entre «antes» y «después»; si no hubo tráfico, igual):'
  $malas = 0
  foreach ($k in ($antes.Keys | Where-Object { $_ -like 'tabla:*' } | Sort-Object)) {
    $a = [long]$antes[$k]; $b = [long]$desp[$k]; $c = if ($r.ContainsKey($k)) { [long]$r[$k] } else { -1 }
    $lo = [Math]::Min($a, $b); $hi = [Math]::Max($a, $b)
    if ($c -lt $lo -or $c -gt $hi) { $malas++; Write-Host ("FALLA {0}: antes={1} después={2} restaurada={3}" -f $k, $a, $b, $c) -ForegroundColor Red }
  }
  Check 'conteos de TODAS las tablas de public' ($malas -eq 0) "$($antes.Keys.Where({$_ -like 'tabla:*'}).Count) tablas comparadas"
  Check 'última migración idéntica' ($r['agg:ultima_migracion'] -eq $antes['agg:ultima_migracion']) $r['agg:ultima_migracion']
  Check 'migraciones sin terminar = 0' ($r['agg:migraciones_sin_terminar'] -eq '0') ''
  if ($antes['agg:ultimo_pedido'] -eq $desp['agg:ultimo_pedido']) { Check 'stock total idéntico' ($r['agg:stock_total'] -eq $antes['agg:stock_total']) $r['agg:stock_total']; Check 'total de pedidos (COP) idéntico' ($r['agg:pedidos_total_cop'] -eq $antes['agg:pedidos_total_cop']) '' }
  else { Write-Host 'INFO  hubo pedidos nuevos durante el respaldo: no se exige igualdad de stock/total (sí de conteos acotados).' -ForegroundColor Yellow }
  Write-Host 'INFO  auth y storage no se restauran en el ensayo (solo se verifican sus filas con 03-verificar-respaldo.ps1); los ARCHIVOS de Storage no forman parte de este respaldo.' -ForegroundColor Yellow
}
finally {
  if (-not $NoLimpiar) { & docker rm -f $Contenedor 2>$null | Out-Null; Write-Host 'Contenedor y datos restaurados ELIMINADOS (contenían datos personales).' }
  else { Write-Host "ATENCIÓN: el contenedor $Contenedor sigue activo con datos personales. Elimínalo con: docker rm -f $Contenedor" -ForegroundColor Yellow }
}
Write-Host ''
if ($ok) { Write-Host 'RESULTADO: RESTAURACIÓN ENSAYADA CORRECTAMENTE.' -ForegroundColor Green; exit 0 } else { Write-Host 'RESULTADO: EL ENSAYO FALLÓ. No migrar.' -ForegroundColor Red; exit 2 }
