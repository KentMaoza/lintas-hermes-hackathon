-- M10 (BUILD-PLAN-CARRIER-SIDE §8): in-app, no-login, order-bounded messaging. Hand-authored,
-- additive only; apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag the
-- soft-lock partial unique indexes on "offers"/"shipments" as drift and DROP them). Adds only the
-- ThreadKind enum + two NEW tables (threads + messages) + their indexes; references nothing existing
-- (the order `state` is the carrier↔customer auto-close signal, read at send time, not an FK here).
-- In-app delivery ONLY — no outbound vendor; NO new cron (unread is derived-on-read).

DO $$ BEGIN
  CREATE TYPE "ThreadKind" AS ENUM ('carrier_driver', 'carrier_customer');
EXCEPTION WHEN duplicate_object THEN null; END $$;

CREATE TABLE IF NOT EXISTS "threads" (
  "id"                 TEXT NOT NULL,
  "kind"               "ThreadKind" NOT NULL,
  "orderId"            TEXT NOT NULL,
  "carrierId"          TEXT NOT NULL,
  "driverId"           TEXT,
  "customerId"         TEXT,
  "shipmentId"         TEXT,
  "carrierLastReadAt"  TIMESTAMP(3),
  "driverLastReadAt"   TIMESTAMP(3),
  "customerLastReadAt" TIMESTAMP(3),
  "closedAt"           TIMESTAMP(3),
  "createdAt"          TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "threads_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "threads_orderId_idx" ON "threads" ("orderId");
CREATE INDEX IF NOT EXISTS "threads_carrierId_idx" ON "threads" ("carrierId");
CREATE INDEX IF NOT EXISTS "threads_driverId_idx" ON "threads" ("driverId");
CREATE INDEX IF NOT EXISTS "threads_shipmentId_idx" ON "threads" ("shipmentId");

CREATE TABLE IF NOT EXISTS "messages" (
  "id"         TEXT NOT NULL,
  "threadId"   TEXT NOT NULL,
  "senderRole" TEXT NOT NULL,
  "senderName" TEXT NOT NULL,
  "body"       TEXT NOT NULL,
  "sentAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "messages_threadId_sentAt_idx" ON "messages" ("threadId", "sentAt");
