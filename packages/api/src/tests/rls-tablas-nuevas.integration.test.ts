/**
 * Permisos mínimos de las tablas nuevas de 0048–0050 (catálogos, ensamblados, blog) contra Postgres REAL y local.
 * Roles equivalentes a los de Supabase: `anon` y `authenticated` (API REST pública con la clave anon) y roles
 * equivalentes al de la API Express (BYPASSRLS tipo `postgres`, y dueño de la tabla sin BYPASSRLS).
 *
 * La base de pruebas se crea (rebuild-dbs.sh) con privilegios por defecto PERMISIVOS (anon/authenticated reciben ALL en
 * tablas nuevas) para comprobar que las migraciones protegen sus tablas aunque el entorno sea permisivo.
 * Se omite sin TEST_DATABASE_URL; solo corre contra una base local cuyo nombre contenga "test".
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
if (TEST_DATABASE_URL) {
  const url = new URL(TEST_DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('TEST_DATABASE_URL debe apuntar a una BD local desechable');
  if (!/test/i.test(url.pathname)) throw new Error('El nombre de la base de pruebas debe contener "test"');
}

/** Tabla → clasificación de sensibilidad (para la matriz documentada). */
const TABLES = [
  'catalogo_precio_reglas', // reglas de precio personalizadas: comercial confidencial
  'product_recipes', 'product_recipe_items', // composición y mano de obra: confidencial
  'assembly_runs', 'assembly_consumptions', // COSTOS reales y trazabilidad de inventario: confidencial
  'blog_categories', 'blog_articles', 'blog_article_events', 'blog_topics', 'blog_generation_runs', // borradores, temas, trazas de IA
] as const;

const WRITE_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] as const;

describe.skipIf(!TEST_DATABASE_URL)('permisos mínimos y RLS de las tablas nuevas (0048–0050)', () => {
  let prisma: PrismaClient;
  const tag = randomUUID().slice(0, 8);
  const apiLike = `api_like_${tag}`.slice(0, 40);
  const ownerLike = `owner_like_${tag}`.slice(0, 40);
  let adminId = '';
  let articleId = '';

  /** Ejecuta `fn` bajo un rol, siempre dentro de una transacción que se revierte. */
  async function asRole<T>(role: string, fn: (q: (sql: string) => Promise<unknown>) => Promise<T>, prelude: string[] = []): Promise<T> {
    let result!: T;
    const sentinel = new Error('rollback-sentinel');
    try {
      await prisma.$transaction(async (tx) => {
        for (const sql of prelude) await tx.$executeRawUnsafe(sql);
        await tx.$executeRawUnsafe(`SET LOCAL ROLE "${role}"`);
        result = await fn((sql) => tx.$queryRawUnsafe(sql));
        throw sentinel;
      });
    } catch (err) {
      if (err !== sentinel) throw err;
    }
    return result;
  }
  const denied = async (role: string, sql: string, prelude: string[] = []) => {
    try { await asRole(role, async (q) => { await q(sql); }, prelude); return null; } catch (e) { return String((e as Error).message); }
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    ({ prisma } = await import('../config/db.js'));
    await prisma.$executeRawUnsafe(`CREATE ROLE "${apiLike}" NOLOGIN BYPASSRLS`);
    await prisma.$executeRawUnsafe(`CREATE ROLE "${ownerLike}" NOLOGIN NOBYPASSRLS`);
    await prisma.$executeRawUnsafe(`GRANT ALL ON ALL TABLES IN SCHEMA public TO "${apiLike}", "${ownerLike}"`);
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO "${apiLike}", "${ownerLike}"`);
    adminId = (await prisma.user.create({ data: { email: `rls-${tag}@test.local`, nombre: 'Rls', apellido: 'T', passwordHash: 'x', role: 'admin' }, select: { id: true } })).id;
    articleId = (await prisma.blogArticle.create({ data: { slug: `rls-${tag}`, titulo: 'Borrador privado de prueba', estado: 'borrador', createdBy: adminId }, select: { id: true } })).id;
  });

  afterAll(async () => {
    await prisma?.$executeRawUnsafe(`DROP OWNED BY "${apiLike}"`).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DROP OWNED BY "${ownerLike}"`).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DROP ROLE IF EXISTS "${apiLike}"`).catch(() => undefined);
    await prisma?.$executeRawUnsafe(`DROP ROLE IF EXISTS "${ownerLike}"`).catch(() => undefined);
    await prisma?.$disconnect();
  });

  it('estado de catálogo: las 10 tablas existen, RLS activa (sin FORCE) y sin ninguna política', async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ relname: string; rls: boolean; force: boolean }>>(
      `SELECT relname, relrowsecurity AS rls, relforcerowsecurity AS force FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[])`, TABLES as unknown as string[]);
    expect(rows.map((r) => r.relname).sort()).toEqual([...TABLES].sort());
    for (const r of rows) expect([r.relname, r.rls, r.force]).toEqual([r.relname, true, false]);
    const policies = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_policies WHERE tablename = ANY($1::text[])`, TABLES as unknown as string[]);
    expect(policies[0].n).toBe(0); // no hay políticas públicas
  });

  it('PUBLIC, anon y authenticated no tienen NINGÚN privilegio de tabla (ni siquiera con privilegios por defecto permisivos)', async () => {
    for (const table of TABLES) {
      for (const role of ['anon', 'authenticated']) {
        for (const priv of WRITE_PRIVS) {
          const r = await prisma.$queryRawUnsafe<Array<{ ok: boolean }>>(`SELECT has_table_privilege('${role}', 'public.${table}', '${priv}') AS ok`);
          expect(r[0].ok, `${role} ${priv} ${table}`).toBe(false);
        }
      }
      const pub = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_class c, aclexplode(c.relacl) a WHERE c.oid = 'public.${table}'::regclass AND a.grantee = 0`);
      expect(pub[0].n, `PUBLIC ${table}`).toBe(0);
    }
  });

  it('anon y authenticated reciben «permission denied» al leer o escribir (borradores, costos y reglas no son accesibles por la API pública)', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const table of TABLES) {
        expect(await denied(role, `SELECT * FROM "${table}" LIMIT 1`), `${role} SELECT ${table}`).toMatch(/permission denied/i);
        expect(await denied(role, `DELETE FROM "${table}"`), `${role} DELETE ${table}`).toMatch(/permission denied/i);
        expect(await denied(role, `UPDATE "${table}" SET id = id`), `${role} UPDATE ${table}`).toMatch(/permission denied/i);
      }
      expect(await denied(role, `INSERT INTO blog_articles (slug, titulo, updated_at) VALUES ('hack-${tag}', 'x', now())`)).toMatch(/permission denied/i);
      expect(await denied(role, `INSERT INTO blog_categories (nombre, slug, updated_at) VALUES ('x', 'hack-${tag}', now())`)).toMatch(/permission denied/i);
    }
  });

  it('defensa en profundidad: si un privilegio por defecto futuro concediera SELECT, RLS sin políticas devuelve 0 filas', async () => {
    for (const role of ['anon', 'authenticated']) {
      const count = await asRole(role, async (q) => (await q('SELECT count(*)::int AS n FROM blog_articles')) as Array<{ n: number }>, [`GRANT SELECT ON blog_articles TO ${role}`]);
      expect(count[0].n, role).toBe(0);
      const rows = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM blog_articles WHERE id = '${articleId}'::uuid`);
      expect(rows[0].n).toBe(1); // el borrador existe: solo el rol legítimo lo ve
    }
  });

  it('el rol legítimo de la API sigue operando: BYPASSRLS (tipo postgres) y dueño de la tabla sin BYPASSRLS pueden leer y escribir', async () => {
    for (const mode of ['bypassrls', 'owner'] as const) {
      const role = mode === 'bypassrls' ? apiLike : ownerLike;
      const prelude = mode === 'owner' ? TABLES.map((t) => `ALTER TABLE "${t}" OWNER TO "${ownerLike}"`) : [];
      const out = await asRole(role, async (q) => {
        const cat = (await q(`INSERT INTO blog_categories (nombre, slug, updated_at) VALUES ('Cat ${mode}', 'cat-${mode}-${tag}', now()) RETURNING id::text AS id`)) as Array<{ id: string }>;
        await q(`UPDATE blog_categories SET descripcion = 'ok' WHERE id = '${cat[0].id}'::uuid`);
        const seen = (await q(`SELECT count(*)::int AS n FROM blog_articles WHERE id = '${articleId}'::uuid`)) as Array<{ n: number }>;
        const costs = (await q('SELECT count(*)::int AS n FROM assembly_runs')) as Array<{ n: number }>;
        await q(`DELETE FROM blog_categories WHERE id = '${cat[0].id}'::uuid`);
        return { seen: seen[0].n, costs: costs[0].n };
      }, prelude);
      expect(out, mode).toEqual({ seen: 1, costs: expect.any(Number) });
    }
  });

  it('la aplicación (Prisma con el rol de conexión) lee y escribe estas tablas con normalidad', async () => {
    const cat = await prisma.blogCategory.create({ data: { nombre: `Cat app ${tag}`, slug: `cat-app-${tag}` } });
    expect(await prisma.blogArticle.count({ where: { id: articleId } })).toBe(1);
    await prisma.blogCategory.delete({ where: { id: cat.id } });
  });

  it('no hay secuencias, vistas ni funciones asociadas a las tablas nuevas (nada más que proteger)', async () => {
    const seq = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_class s JOIN pg_depend d ON d.objid = s.oid WHERE s.relkind = 'S' AND d.refobjid = ANY(SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[]))`, TABLES as unknown as string[]);
    expect(seq[0].n).toBe(0);
    const views = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid JOIN pg_class v ON v.oid = r.ev_class WHERE v.relkind IN ('v','m') AND d.refobjid = ANY(SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relname = ANY($1::text[]))`, TABLES as unknown as string[]);
    expect(views[0].n).toBe(0);
    const fns = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~ '(blog_|assembly_|product_recipe|catalogo_precio)'`);
    expect(fns[0].n).toBe(0);
  });

  it('A18 queda independiente: esta migración no toca products_public ni las políticas de tablas existentes', async () => {
    const view = await prisma.$queryRawUnsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM pg_class WHERE relname = 'products_public'`);
    // La vista de 0026 existe tal cual (la corrección A18 es un cambio aparte); aquí solo se comprueba que no la hemos alterado ni borrado.
    expect(view[0].n).toBe(1);
    const sql = (await import('node:fs')).readFileSync(`${process.cwd()}/prisma/migrations/0050_blog_seo_geo/migration.sql`, 'utf8') + (await import('node:fs')).readFileSync(`${process.cwd()}/prisma/migrations/0049_productos_ensamblados/migration.sql`, 'utf8') + (await import('node:fs')).readFileSync(`${process.cwd()}/prisma/migrations/0048_catalogos_personalizados/migration.sql`, 'utf8');
    expect(sql).not.toMatch(/products_public/);
    expect(sql).not.toMatch(/CREATE POLICY|DROP POLICY|ALTER POLICY/i);
    expect(sql).not.toMatch(/FORCE ROW LEVEL SECURITY/i);
  });
});
