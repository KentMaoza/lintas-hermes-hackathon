-- Wave 1 / Migration A of BUILD-PLAN-SUPIR-CHAT.md: the two new ThreadKinds for the supir chat
-- shell. ENUM-ADD ONLY — deliberately SEPARATE from 20260619010000 (which USES these values in the
-- partial-index predicates): Postgres forbids using a newly-added enum value in the SAME transaction
-- that adds it, and Prisma applies each migration in its own transaction, so these values are
-- committed here before the next migration references them (the rev-31 / 'system'-channel lesson).
--
-- Hand-authored; apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag + DROP the
-- soft-lock partial unique indexes on offers/shipments + the M10/system thread partial indexes).

ALTER TYPE "ThreadKind" ADD VALUE IF NOT EXISTS 'driver_standing';
ALTER TYPE "ThreadKind" ADD VALUE IF NOT EXISTS 'fleet_group';
