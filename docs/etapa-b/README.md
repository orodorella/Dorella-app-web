# Etapa B — respaldo, migraciones, despliegue y reversión (procedimiento)

> **Estado: SOLO PROCEDIMIENTO.** Nada de esto se ejecutó contra producción. **No existe todavía un respaldo verificado de la etapa B (T2)**:
> los respaldos T0/T1 de la etapa A son anteriores a la migración 0046 y a la publicación de A-web/A-api; no sustituyen a T2.
> Las credenciales **nunca** se escriben en este documento, en el repositorio ni en el chat.

Alcance de esta carpeta (rama B1): migraciones 0048, 0049 y 0050 (aditivas; **no hay 0051**), su verificación, su reversión y los scripts de respaldo.

| Archivo | Para qué |
|---|---|
| `verificacion-post-migracion.sql` | Solo `SELECT`. 109 comprobaciones de 0046/0048/0049/0050 (tablas, columnas, RLS, permisos, restricciones). |
| `registro-migraciones.sql` | `INSERT` idempotente en `_prisma_migrations` de 0048–0050 (con SHA-256 de cada archivo) + sus `SELECT` de comprobación. |
| `rollback-0049-despues-de-uso.sql` | Reversión de 0049 **si ya hubo ensamblajes reales** (ver §6.2). |
| `respaldos/` | Scripts de respaldo lógico, verificación e ensayo de restauración (local, solo lectura sobre Supabase). |
| `ensayo/` | Ensayo local completo de las migraciones (partiendo del estado de producción) con uso real y reversión. |

## 0. Qué se protege y por qué no se confía en una restauración completa
- Supabase hace respaldos físicos diarios; **PITR no está habilitado**; restaurar la base completa reemplaza todo lo ocurrido desde la copia (pedidos y pagos nuevos incluidos).
  Por eso el plan descansa en: migraciones **aditivas** (no cambian ni borran filas existentes), reversión de código y un **respaldo lógico inmediato (T2)** para una restauración **selectiva**.
- Los respaldos de PostgreSQL **no incluyen Storage**. Esta etapa agrega logos de catálogos en `products/catalogs/...` (archivos nuevos; no se modifican los existentes): el bucket ya está respaldado por la etapa A; repetir el paso de Storage (§3.4) es opcional pero recomendable.
- Ojo: en Supabase el proyecto llamado **«dorella-dev» es la base de PRODUCCIÓN**. Confirmar el proyecto antes de pegar cualquier SQL.

## 1. T-1 día (preparación)
- [ ] Panel de Supabase → *Database → Backups*: anotar la hora de la última copia física (< 24 h) y estado «completed».
- [ ] Elegir ventana de bajo tráfico y una persona que vigile pedidos/pagos.
- [ ] Decidir si se **pausan** los despliegues automáticos de Railway y los builds de ramas de Cloudflare durante la ventana (hoy hacen deploy desde `main`).
- [ ] Volumen cifrado (BitLocker/VeraCrypt) **fuera del repositorio**, p. ej. `E:\respaldos\T2`. Nada a OneDrive/Drive/chat. Espacio libre ≥ 3× el tamaño de la base.
- [ ] Anotar: commit de producción actual de `main`, versión actual del Worker de Cloudflare, deploy actual de Railway, hora UTC de inicio.
- [ ] Revisar y ejecutar (solo lectura) la consulta de catálogos existentes de `docs/catalogos-autorizacion.md` y guardar el resultado.
- [ ] En Railway comprobar que `NODE_ENV=production` esté definida en el servicio `api`. Si faltara, el simulador de IA queda **bloqueado igual** (falla cerrado), pero otras partes del API se comportan distinto en desarrollo.

## 2. Reglas de oro (no negociables)
1. **No se migra sin respaldo T2 verificado** (§3.5). Cualquier `FALLA` en 03 o 04 ⇒ repetir el respaldo; no migrar.
2. Migraciones **una por una**, en orden 0048 → 0049 → 0050, cada una con su verificación en verde antes de la siguiente.
3. **Migraciones antes que el código**: B1 necesita las tablas; el código antiguo sigue funcionando con las tablas nuevas (ensayado, §5).
4. **No** ejecutar `prisma migrate deploy` contra producción (0030 usa `CREATE INDEX CONCURRENTLY`): las migraciones se aplican a mano en el SQL Editor.
5. IA, trabajador y cron **apagados**: no definir `ANTHROPIC_API_KEY`, `BLOG_GENERATION_WORKER` ni `BLOG_CRON_SECRET` en esta etapa.

## 3. Respaldo T2 (lo ejecuta una persona, en su PC; solo lee de Supabase)
Los scripts viven en `docs/etapa-b/respaldos/` (copia probada de los de la etapa A; ahora aceptan `-Etiqueta T2`). Cada paso dice si toca Supabase.

**3.1 Auditoría estática de los scripts [lectura local]**
```powershell
cd docs\etapa-b\respaldos
pwsh -NoProfile -ExecutionPolicy Bypass -File .\00-auditar-scripts.ps1
```
Debe terminar con `AUDITORÍA: TODO PASS`. Una sola `FALLA` ⇒ no continuar.

**3.2 Datos de conexión (sin contraseña)**: en Railway → servicio `api` → variables → `DIRECT_URL`, anotar **solo** usuario (`postgres.<ref>`), host y que el puerto sea 5432 (conexión directa o *session pooler*, no el pooler transaccional 6543).

**3.3 Prueba de conexión [una consulta de solo lectura]**
```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\02-backup-t0.ps1 -PgHost <host> -Port 5432 -User <usuario> -Base postgres -SoloProbarConexion
```
Pide la contraseña oculta. Máximo 2 intentos seguidos; **no reiniciar la contraseña**. Si viene de una URL, repetir una vez con `-PasswordCodificadaEnUrl`.

**3.4 Respaldo T2 [crea archivos locales; solo lee de Supabase]**
```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\02-backup-t0.ps1 -PgHost <host> -Port 5432 -User <usuario> -Base postgres `
  -OutDir E:\respaldos\T2 -PgImage postgres:17 -IncluirAuth -IncluirStorageMeta -Etiqueta T2
```
Genera `dorella-T2-<fecha>-{public.dump, estructura.sql, criticas.dump, auth.sql, storage-meta.sql, manifiesto-antes.txt, manifiesto-despues.txt, pg_dump.log, SHA256SUMS.txt, LEEME.txt}`.
Storage (opcional, recomendado): `08-descargar-storage-publico.ps1 -MetaFile <...-storage-meta.sql> -OutDir E:\respaldos\T2\storage-products` (descarga pública anónima, sin credenciales).

**3.5 Verificar — el respaldo solo «existe» si TODO esto es verdad**
```powershell
pwsh -NoProfile -ExecutionPolicy Bypass -File .\03-verificar-respaldo.ps1 -OutDir E:\respaldos\T2 -PgImage postgres:17          # integridad e índice
pwsh -NoProfile -ExecutionPolicy Bypass -File .\04-ensayo-restauracion.ps1 -OutDir E:\respaldos\T2 -PgImage postgres:17 -Port 55611   # restauración REAL en Docker local
```
(`-Port 55611`: en algunas máquinas Windows el 55499 por defecto cae en un rango reservado.)
- [ ] 03: `RESULTADO: RESPALDO VÁLIDO` (huellas SHA-256, índice del `.dump`, tablas esenciales, manifiestos).
- [ ] 04: `RESULTADO: RESTAURACIÓN ENSAYADA CORRECTAMENTE` con 0 errores (restauración estricta, extensiones en sus esquemas, conteos de **todas** las tablas dentro de [antes, después], última migración idéntica, stock y total de pedidos idénticos).
- [ ] Última migración del manifiesto = **0046_auth_identity_verification** (la que está en producción hoy).
- [ ] Archivos dentro del volumen cifrado; `SHA256SUMS.txt` copiado **aparte** (otro medio) para detectar alteraciones.
- [ ] Registro completado (plantilla):

| Campo | Valor |
|---|---|
| Fecha/hora UTC del respaldo | |
| Quién lo hizo | |
| Versión de servidor / de `pg_dump` | |
| Tamaño de `public.dump` | |
| SHA-256 de `public.dump` | |
| Filas de `users` / `orders` / `products` / `inventory_lots` / `catalogos` en el manifiesto | |
| Resultado de 03 / de 04 (pegar las líneas finales) | |
| Última migración en el manifiesto | |

**Si falta cualquier casilla, el respaldo NO está verificado y no se migra.** Quien prepara estos documentos no puede declarar que el respaldo existe: solo lo puede declarar quien ejecutó 03 y 04 con el resultado anterior.

## 4. Migraciones (SQL Editor de Supabase de **producción**; las ejecuta una persona)
Para cada migración `M` en orden **0048 → 0049 → 0050**:
1. Abrir `packages/api/prisma/migrations/M/migration.sql` **desde el repositorio** (contenido LF; no desde una copia con CRLF).
2. Pegar en el SQL Editor envuelto en una transacción: `BEGIN;` … `COMMIT;` y ejecutar. Debe terminar sin error. (Idempotente: repetirla no daña.)
3. Ejecutar `verificacion-post-migracion.sql` completo (solo lectura). Las filas de la migración recién aplicada y de las anteriores deben ser `OK`; las de migraciones aún no aplicadas mostrarán `FALLA` y es lo esperado. **Cualquier `FALLA` de una ya aplicada ⇒ parar** (no seguir; ver §6).
4. Comprobar que la tienda sigue funcionando (inicio de sesión, catálogo, un pedido de prueba **sin pago real**) y revisar logs de Railway.
5. Registrar la migración (§4.1).

Notas de bloqueo (tamaños pequeños, segundos): 0048 agrega una columna con valor por defecto a `catalogo_productos`; 0049 agrega una columna nula y un índice a `inventory_movements` y **3 valores a enums**; ninguna reescribe tablas grandes. Verificar antes `select count(*) from inventory_movements` (si fuera ≫ 1 millón, avisar para crear el índice fuera de la transacción).

### 4.1 Registro en `_prisma_migrations` (una vez aplicadas y verificadas)
Ejecutar `registro-migraciones.sql` (idempotente, una fila por migración). El SHA-256 es el de los bytes LF del archivo, igual que calcula Prisma. Es una escritura mínima y reversible (`DELETE` de la fila). Esperado: total de filas **48 + 3 = 51** y 1 sin terminar (la entrada 0030 ya conocida).

## 5. Ensayo previo (ya ejecutado localmente; repetible)
`ensayo/ensayo-b.sh` reproduce el estado de producción (migraciones ≤0046 + el cliente Prisma de `main`), siembra datos sintéticos y aplica 0048, 0049 y 0050 una a una en transacción con ON_ERROR_STOP.
Resultado del ensayo (BD local desechable, 2026-12-07):

| Comprobación | Resultado |
|---|---|
| `verificacion-post-migracion.sql` tras cada migración | 26 → 72 → 109 comprobaciones acumuladas, **0 FALLA** |
| Cliente Prisma de `main` (el código de producción hoy) tras cada migración | lee los 34 modelos y ejecuta 11 operaciones de escritura (revertidas): **OK** |
| Datos existentes (conteos + checksums de 6 tablas) tras cada migración | **idénticos** |
| Uso real con el cliente nuevo (receta, 2 ensamblajes, 1 reversión, catálogo con regla, artículo) | OK |
| Cliente de `main` con filas de ensamble presentes | **FALLA**: `Value 'ensamble' not found in enum 'LotType'` (por eso existe §6.2) |
| Tras `rollback-0049-despues-de-uso.sql` | el cliente de `main` vuelve a leer todo; stock total, lotes, valor del inventario y movimientos **idénticos** |
| `down.sql` de 0050 y 0048 | OK; el cliente de `main` sigue leyendo todo; el esquema solo difiere en los valores de ENUM |

## 6. Despliegue y reversión
**Orden:** (T2 verificado) → migraciones 0048 → 0049 → 0050 → **PR B1** (Railway) → verificación → **PR B2** (Cloudflare) → verificación → activación gradual. IA después y aparte.

| Situación | Qué hacer |
|---|---|
| Falla una migración al aplicarla | La transacción se deshace sola. No seguir. Revisar el error; el código sigue en `main` y funciona. |
| Problema tras desplegar **B2** (web) | Revertir el PR B2 / volver a la versión anterior del Worker en Cloudflare. B1 (API) puede quedarse: es compatible con la web antigua (§7). |
| Problema tras desplegar **B1** (API), **sin** ensamblajes reales aún | Revertir el PR B1 (Railway redeploya `main`). Las tablas nuevas quedan sin uso (inocuas). |
| Problema tras **B1** y **ya hay** ensamblajes reales | §6.2 antes de volver al código anterior. |
| Quitar catálogos/blog | Preferible **dejar** las tablas. `down.sql` de 0048 borra las reglas de precio y el de 0050 borra los artículos: solo si se aceptan esas pérdidas. |
| IA (cuando se active) | Quitar `ANTHROPIC_API_KEY` la apaga al instante; «Cancelar programación» detiene un artículo programado. |

### 6.1 Qué no se puede deshacer
`ALTER TYPE … ADD VALUE` (0049) agrega `'ensamble'` a `LotType` y `'ensamble_salida'`, `'ensamble_entrada'`, `'ensamble_reversion'` a `MovementType`; PostgreSQL **no permite quitar valores de un ENUM**. Quedan sin uso y son inocuos mientras ninguna fila los use.

### 6.2 Volver al código anterior DESPUÉS de haber ensamblado
Con filas que usan esos valores, el código anterior no puede leer `inventory_lots` / `inventory_movements`. Procedimiento (con respaldo verificado, API detenida o en mantenimiento):
1. `select tipo, count(*) from inventory_lots where tipo::text='ensamble' group by 1;` y lo mismo con `inventory_movements where tipo::text like 'ensamble%'` (anotar cantidades y el total de stock/valor antes).
2. Ejecutar `rollback-0049-despues-de-uso.sql` completo (una transacción: cambia solo las **etiquetas** a `compra`/`ajuste`, desvincula `assembly_id`, **aborta** si queda alguna fila con valores nuevos y elimina las tablas de 0049).
3. Comprobar que stock total, número de lotes, valor del inventario y movimientos no cambiaron; revertir entonces el PR B1.
Efecto a conocer: los reportes que separan «compras» y «ajustes» incluirán esas filas con esas etiquetas (queda anotado en `observaciones`/`motivo`).

## 7. Compatibilidad verificada (resumen)
- **B1 ∩ B2 = ∅ archivos**; la fusión de ambas ramas produce **exactamente el mismo árbol** que la rama completa probada de punta a punta.
- **Lockfile: B1 no lo modifica** (idéntico al de `main`); el proveedor de IA usa `fetch` nativo. Medido: con el SDK oficial instalado, el Worker de Cloudflare cambiaba (empaquetaba `@opentelemetry/api`: +52 archivos, +183 KB); sin él, no.
- **B2 sola** sobre `main` (lockfile de `main`): tipos, pruebas y build (incl. `opennextjs-cloudflare build`) OK.
- **B1 sola** sobre `main`: tipos, build como Railway y suite del API OK.
- **Web antigua + API B1**: ver el informe del PR (humo con la web publicada).
- **B2 requiere B1** ya desplegada (usa `/api/catalogos`, `/api/admin/ensamblados`, `/api/blog`). Por eso el orden B1 → B2.

## 8. Después de cada despliegue (humo)
Inicio de sesión (cliente y admin), `GET /api/products` con precios por nivel y **sin** `precio_base`, un pedido de prueba sin pago real, `/catalogo`, `/blog`, `/sitemap.xml`, `/robots.txt`, un catálogo existente en `/c/<slug>` (200) y uno inexistente (404), `/admin` con admin, y que los logs de Railway no muestren errores 5xx nuevos.

## 9. Lo que NO se hace en esta etapa
No fusionar a `main` sin revisión; no ejecutar `migrate deploy`; no definir variables de IA/worker/cron; no modificar catálogos, inventario, productos ni usuarios reales; no pagos reales; no tocar Mercado Pago.
