-- Wave B item 6b (LintasJalur alignment): the customer goods step now captures structured
-- per-mode cargo (unit rows with P/L/T, or per-mode measures) instead of a single weight.
-- Hand-authored, additive only; apply with `prisma migrate deploy` (NOT `migrate dev`, which
-- would flag the soft-lock partial indexes as drift and drop them — see the M3 migration header).
--
-- One nullable JSONB column. `weightTon` (already present) stays the derived figure sourcing
-- filters on (`maxTon >= weightTon`); `cargoItems` is the detail shown to the customer/driver.

ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "cargoItems" JSONB;
