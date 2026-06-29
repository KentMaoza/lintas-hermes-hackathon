-- Phase READINESS (BUILD-PLAN-CARRIER-SIDE §5): the carrier "Siap jalan" availability writer.
-- Hand-authored, additive only; apply with `prisma migrate deploy` (NOT `migrate dev`, which
-- would flag the soft-lock partial unique indexes on "offers"/"shipments" as drift and DROP
-- them — see the M3 migration header). Adds only NEW columns + a NEW append-only table.
--
--   trucks.unavailableUntil  — the down-window auto-return instant (null = "until I activate",
--                              never auto-returned). Only meaningful while state = 'offline'.
--   trucks.unavailableReason — the rest reason chip ('servis' | 'supir' | 'lainnya').
--   truck_readiness_events   — append-only audit of every readiness transition (manual taps,
--                              fleet "Libur hari ini", and the cron auto-return). Reputation-
--                              NEUTRAL (readiness never writes ReputationEvent). Soft-ref scalars.

ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "unavailableUntil" TIMESTAMP(3);
ALTER TABLE "trucks" ADD COLUMN IF NOT EXISTS "unavailableReason" TEXT;

CREATE TABLE IF NOT EXISTS "truck_readiness_events" (
  "id"               TEXT NOT NULL,
  "carrierId"        TEXT NOT NULL,
  "truckId"          TEXT NOT NULL,
  "fromState"        TEXT NOT NULL,
  "toState"          TEXT NOT NULL,
  "reason"           TEXT,
  "unavailableUntil" TIMESTAMP(3),
  "actorAccountId"   TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "truck_readiness_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "truck_readiness_events_truckId_idx" ON "truck_readiness_events" ("truckId");
CREATE INDEX IF NOT EXISTS "truck_readiness_events_carrierId_idx" ON "truck_readiness_events" ("carrierId");
