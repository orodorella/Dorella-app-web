-- Revertir primero el código que usa estas estructuras. Se pierden los correos verificados y los enlaces pendientes.
DROP TRIGGER IF EXISTS users_clear_email_verification_trg ON "users";
DROP FUNCTION IF EXISTS users_clear_email_verification();
DROP TABLE IF EXISTS "email_verification_tokens";
ALTER TABLE "password_reset_tokens" DROP COLUMN IF EXISTS "account_email";
ALTER TABLE "users" DROP COLUMN IF EXISTS "email_verified_at";
ALTER TABLE "users" DROP COLUMN IF EXISTS "session_version";
-- Para poder volver a aplicar la migración con `migrate deploy` más adelante:
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '0046_auth_identity_verification';
