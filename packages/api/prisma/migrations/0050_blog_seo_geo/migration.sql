-- Blog (SEO/GEO): aditiva e idempotente. Numerada 0050 (0046 S3/S4, 0047 A18, 0048 catálogos, 0049 ensamblados).
CREATE TABLE IF NOT EXISTS "blog_categories" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "nombre" VARCHAR(120) NOT NULL,
  "slug" VARCHAR(120) NOT NULL,
  "descripcion" VARCHAR(400),
  "orden" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "blog_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "blog_categories_slug_key" ON "blog_categories"("slug");

CREATE TABLE IF NOT EXISTS "blog_articles" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "slug" VARCHAR(120) NOT NULL,
  "titulo" VARCHAR(200) NOT NULL,
  "resumen" VARCHAR(400) NOT NULL DEFAULT '',
  "contenido" TEXT NOT NULL DEFAULT '',
  "meta_titulo" VARCHAR(70),
  "meta_descripcion" VARCHAR(170),
  "imagen_url" VARCHAR(500),
  "imagen_alt" VARCHAR(200),
  "category_id" UUID,
  "autor_nombre" VARCHAR(120) NOT NULL DEFAULT 'Equipo D''orella',
  "faq" JSONB NOT NULL DEFAULT '[]',
  "related_product_ids" UUID[] NOT NULL DEFAULT '{}',
  "estado" VARCHAR(20) NOT NULL DEFAULT 'borrador',
  "origen" VARCHAR(10) NOT NULL DEFAULT 'manual',
  "proveedor_ia" VARCHAR(40),
  "generation_run_id" UUID,
  "created_by" UUID,
  "updated_by" UUID,
  "approved_by" UUID,
  "approved_at" TIMESTAMPTZ(3),
  "rejected_by" UUID,
  "rejected_at" TIMESTAMPTZ(3),
  "motivo_rechazo" VARCHAR(500),
  "published_at" TIMESTAMPTZ(3),
  "unpublished_at" TIMESTAMPTZ(3),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "blog_articles_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "blog_articles_estado_chk" CHECK ("estado" IN ('borrador','en_revision','aprobado','rechazado','publicado','despublicado')),
  CONSTRAINT "blog_articles_origen_chk" CHECK ("origen" IN ('manual','ia')),
  -- Defensa en la base: nada llega a aprobado/publicado/despublicado sin una aprobación registrada, y nada se publica sin fecha.
  CONSTRAINT "blog_articles_approval_chk" CHECK ("estado" NOT IN ('aprobado','publicado','despublicado') OR "approved_at" IS NOT NULL),
  CONSTRAINT "blog_articles_published_chk" CHECK ("estado" <> 'publicado' OR "published_at" IS NOT NULL),
  CONSTRAINT "blog_articles_ia_approval_chk" CHECK ("origen" <> 'ia' OR "estado" NOT IN ('aprobado','publicado','despublicado') OR "approved_by" IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "blog_articles_slug_key" ON "blog_articles"("slug");
CREATE INDEX IF NOT EXISTS "blog_articles_estado_published_at_idx" ON "blog_articles"("estado", "published_at" DESC);
CREATE INDEX IF NOT EXISTS "blog_articles_category_id_idx" ON "blog_articles"("category_id");

CREATE TABLE IF NOT EXISTS "blog_article_events" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "article_id" UUID NOT NULL,
  "actor_id" UUID,
  "accion" VARCHAR(40) NOT NULL,
  "de_estado" VARCHAR(20),
  "a_estado" VARCHAR(20),
  "nota" VARCHAR(500),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "blog_article_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "blog_article_events_article_id_created_at_idx" ON "blog_article_events"("article_id", "created_at");

CREATE TABLE IF NOT EXISTS "blog_topics" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tema" VARCHAR(200) NOT NULL,
  "palabras_clave" TEXT[] NOT NULL DEFAULT '{}',
  "instrucciones" VARCHAR(1000),
  "category_id" UUID,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "ultima_generacion" TIMESTAMPTZ(3),
  "ultimo_intento" TIMESTAMPTZ(3),
  "fallos_seguidos" INTEGER NOT NULL DEFAULT 0,
  "created_by" UUID,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "blog_topics_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "blog_generation_runs" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "tipo" VARCHAR(12) NOT NULL,
  "estado" VARCHAR(12) NOT NULL DEFAULT 'en_curso',
  "topic_id" UUID,
  "article_id" UUID,
  "proveedor" VARCHAR(40) NOT NULL,
  "modelo" VARCHAR(80),
  "tokens_estimados" INTEGER,
  "error" TEXT,
  "motivo_omision" VARCHAR(200),
  "clave_ejecucion" VARCHAR(120) NOT NULL,
  "triggered_by" UUID,
  "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finished_at" TIMESTAMPTZ(3),
  CONSTRAINT "blog_generation_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "blog_generation_runs_tipo_chk" CHECK ("tipo" IN ('programada','manual')),
  CONSTRAINT "blog_generation_runs_estado_chk" CHECK ("estado" IN ('en_curso','completada','fallida','omitida'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "blog_generation_runs_clave_ejecucion_key" ON "blog_generation_runs"("clave_ejecucion");
CREATE INDEX IF NOT EXISTS "blog_generation_runs_started_at_idx" ON "blog_generation_runs"("started_at" DESC);

DO $$ BEGIN ALTER TABLE "blog_articles" ADD CONSTRAINT "blog_articles_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "blog_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "blog_article_events" ADD CONSTRAINT "blog_article_events_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "blog_articles"("id") ON DELETE CASCADE ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "blog_topics" ADD CONSTRAINT "blog_topics_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "blog_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "blog_generation_runs" ADD CONSTRAINT "blog_generation_runs_topic_id_fkey" FOREIGN KEY ("topic_id") REFERENCES "blog_topics"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER TABLE "blog_generation_runs" ADD CONSTRAINT "blog_generation_runs_article_id_fkey" FOREIGN KEY ("article_id") REFERENCES "blog_articles"("id") ON DELETE SET NULL ON UPDATE CASCADE; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ---------------------------------------------------------------------------------------------
-- Permisos mínimos (mismo patrón que 0046): estas tablas se administran EXCLUSIVAMENTE mediante la API Express
-- (rol de conexión de Prisma). Ni PUBLIC ni los roles de la API REST de Supabase (anon / authenticated) deben leer
-- ni escribir: se revoca todo y se activa RLS SIN políticas (defensa en profundidad: aunque un privilegio por defecto
-- futuro concediera acceso, RLS devolvería 0 filas). No se crean políticas públicas. No se usa FORCE: el dueño de la
-- tabla y los roles con BYPASSRLS (la API) siguen operando con normalidad. Idempotente.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['blog_categories','blog_articles','blog_article_events','blog_topics','blog_generation_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM anon', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
      EXECUTE format('REVOKE ALL ON TABLE %I FROM authenticated', t);
    END IF;
  END LOOP;
END $$;
