# MSH shared core (AWS) — contract v1

See `docs/architecture/msh-unified-core.md`. Draft only; not applied anywhere.

- `migrations/000-core.sql` — schema `core` (users, companies, memberships, module_roles, external_ids, audit) with forced RLS.
- `lambda/auth.mjs` — `makeAppwriteAuthorizer`, `identityFromEvent`, `withActor`, `requireModuleRole`.
- Tests: `npm ci && npm test` (embedded PostgreSQL via PGlite).

Module migrations: create `<module>_owner` (NOLOGIN) and `<module>_api` (LOGIN, IAM, NOBYPASSRLS, NOINHERIT); grant
`USAGE ON SCHEMA core`, `EXECUTE` on `core.current_user_id()`, `core.resolve_user(text,text)`,
`core.has_module_role(uuid,text,text[])`, `core.is_member(uuid)`, and `REFERENCES` for FKs. Never write to `core`.

P3 adds `migrations/001-employer-onboarding.sql`: a separately privileged,
execute-only administrator service role and fixed employer onboarding operation.
The actor must hold an explicit `core.platform_roles` grant
(`platform`/`employer_admin`, written only by migration/DB admin). The function is owned by a dedicated
NOLOGIN `core_onboarding_owner`; its INSERT policies target only that role, so `core_owner` gains no
write surface. Module runtime privileges remain unchanged; covered by `tests/employer-onboarding.test.mjs`.
The MedS Hub Jobs operator command/workflow lives in `infra/aws-pharmalink/admin/` (PR #298).
