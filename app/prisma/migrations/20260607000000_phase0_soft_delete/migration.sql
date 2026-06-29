-- Phase 0 (BUILD-PLAN-CARRIER-SIDE §4): field-scoped editability refactor.
-- Introduces the soft-delete convention (DATA-MODEL §0: deletes are soft, never hard).
-- Hand-authored, additive only; apply with `prisma migrate deploy` (NOT `migrate dev`,
-- which would flag the soft-lock partial unique indexes on "offers"/"shipments" as drift
-- and DROP them — see the M3 migration header / restore_offer_orderid_state_index).
--
-- Two new nullable columns:
--   trucks.deletedAt  — set when a carrier removes a truck (carrier-repo.removeTruck).
--   drivers.deletedAt — set when a carrier removes a driver (carrier-repo.removeDriver).
-- A soft-deleted row is excluded from sourcing, the verification gate, the fleet view,
-- and the assign dropdown via an added `deletedAt: null` filter on those reads; the row
-- itself survives so shipment history + disputes stay intact.
-- No index yet (pilot N is small; reads filter `deletedAt: null` over a per-carrier set).

ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
ALTER TABLE "drivers" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP(3);
