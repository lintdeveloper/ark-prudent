-- Rename users.subject to users.external_id. The value is unchanged: the identity provider's
-- permanent id for the person (the token's `sub` claim). "subject" is JWT vocabulary; external_id
-- says what it is to a reader of this schema. Additive: earlier migrations are unchanged.
ALTER TABLE "users" RENAME COLUMN "subject" TO "external_id";
ALTER INDEX "users_tenant_id_subject_key" RENAME TO "users_tenant_id_external_id_key";
