-- Wave B item 3 (LintasJalur alignment): the fleet onboarding step now captures the
-- operational specs the design has + sourcing needs. Hand-authored, additive only;
-- apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag the soft-lock
-- partial indexes on "offers"/"shipments" as drift and drop them — see the M3 migration header).
--
-- Three new nullable Truck columns:
--   typeCustomName — free label for a modified/custom unit ("Unit lain"); `type` stays the
--                    closest standard type so sourcing (type → class) is unchanged (D2).
--   kondisi        — 'standar' | 'modif' (per-vehicle condition).
--   catatan        — free-text notes.
-- (maxTon + bakP/L/T already existed; the form just never set them — that was the P0
--  "unsourceable truck" bug. truckMissing now gates on maxTon so it can't be null on a
--  verified truck.)

ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "typeCustomName" TEXT;
ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "kondisi" TEXT;
ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "catatan" TEXT;
