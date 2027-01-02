-- 0012: withdrawn, never applied. Nothing to run.
--
-- It was written while the database was paused, believing that no function could save a role's permissions.
-- The live database already has public.set_role_permissions(uuid, uuid, uuid[], uuid[], text), with the same
-- parameters and stricter checks (permission.assign, invitations revoked when a role changes). Applying the
-- old text of this file would have replaced it with a weaker one. The number is kept so the sequence is clear.
SELECT 1;
