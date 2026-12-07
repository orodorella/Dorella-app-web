-- Verificación de identidad del correo. Aditiva, sin relleno e idempotente: el código anterior funciona igual.
-- users.email_verified_at: cuándo se probó que la persona controla el correo. Las cuentas existentes quedan en NULL.
-- users.session_version: sube al revocar sesiones e invalida los tokens de acceso ya emitidos.
-- email_verification_tokens: enlaces de verificación y de cambio de correo (solo se guarda el hash).
-- ALTER TABLE pide un bloqueo exclusivo: si no lo consigue en 3 s, falla en vez de frenar la tienda.
SET lock_timeout = '3s';

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "email_verified_at" TIMESTAMPTZ(3);
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "session_version" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS "email_verification_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "purpose" VARCHAR(20) NOT NULL,
    "new_email" VARCHAR(255),
    "account_email" VARCHAR(255),
    "token_hash" VARCHAR(128) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_verification_tokens_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "email_verification_tokens_token_hash_key" ON "email_verification_tokens"("token_hash");
CREATE INDEX IF NOT EXISTS "email_verification_tokens_user_id_idx" ON "email_verification_tokens"("user_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_verification_tokens_user_id_fkey') THEN
    ALTER TABLE "email_verification_tokens"
      ADD CONSTRAINT "email_verification_tokens_user_id_fkey"
      FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Cada enlace guarda el correo de la cuenta cuando se emitió: si la cuenta cambia de correo por otra vía
-- (p. ej. la API anterior), los enlaces ya emitidos dejan de poder verificarla. Los enlaces anteriores a esta
-- migración quedan en NULL: pueden cambiar la contraseña pero nunca verificar el correo.
ALTER TABLE "password_reset_tokens" ADD COLUMN IF NOT EXISTS "account_email" VARCHAR(255);
ALTER TABLE "email_verification_tokens" ADD COLUMN IF NOT EXISTS "account_email" VARCHAR(255);

-- Tabla nueva en `public`: sin acceso por la API pública de Supabase. La API de D'orella entra con el rol dueño.
ALTER TABLE "email_verification_tokens" ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON TABLE "email_verification_tokens" FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON TABLE "email_verification_tokens" FROM authenticated;
  END IF;
END $$;

-- Red de seguridad: si una escritura directa (la API anterior tras un retroceso, o soporte por SQL) cambia el correo
-- de una cuenta SIN tocar la verificación, esta se borra: un correo nuevo nunca hereda la verificación del anterior.
-- El cambio de correo de la API nueva escribe la verificación a la vez, así que no se ve afectado.
CREATE OR REPLACE FUNCTION users_clear_email_verification() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  -- Se compara igual que la API (sin espacios y sin distinguir mayúsculas): solo un cambio real de dirección borra la verificación.
  IF lower(btrim(NEW.email)) IS DISTINCT FROM lower(btrim(OLD.email))
     AND NEW.email_verified_at IS NOT DISTINCT FROM OLD.email_verified_at THEN
    NEW.email_verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  REVOKE ALL ON FUNCTION users_clear_email_verification() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION users_clear_email_verification() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION users_clear_email_verification() FROM authenticated;
  END IF;
END $$;

DROP TRIGGER IF EXISTS users_clear_email_verification_trg ON "users";
CREATE TRIGGER users_clear_email_verification_trg
  BEFORE UPDATE OF "email" ON "users"
  FOR EACH ROW EXECUTE FUNCTION users_clear_email_verification();

RESET lock_timeout;
