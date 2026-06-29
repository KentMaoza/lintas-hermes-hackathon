-- Phase P1 (BUILD-PLAN-CARRIER-SIDE §7): per-carrier rate cards. Hand-authored, additive only;
-- apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag the soft-lock partial
-- unique indexes on "offers"/"shipments" as drift and DROP them — see the M3 migration header).
-- Adds two NEW tables only (one rate card per carrier + its normalized tariff rows). Pricing is
-- DISPLAY + PERSIST only — no money charge is wired (the DP charge stays gated on 1.6/1.9).

CREATE TABLE IF NOT EXISTS "carrier_rate_cards" (
  "id"        TEXT NOT NULL,
  "carrierId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "carrier_rate_cards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "carrier_rate_cards_carrierId_key" ON "carrier_rate_cards" ("carrierId");

CREATE TABLE IF NOT EXISTS "rate_items" (
  "id"         TEXT NOT NULL,
  "rateCardId" TEXT NOT NULL,
  "cls"        TEXT NOT NULL,
  "routeKey"   TEXT,
  "amountIDR"  BIGINT NOT NULL,
  "basis"      TEXT NOT NULL,
  "rawSource"  TEXT,
  "confidence" TEXT,
  "opsFlagged" BOOLEAN NOT NULL DEFAULT false,
  "createdAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "rate_items_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "rate_items_rateCardId_idx" ON "rate_items" ("rateCardId");
