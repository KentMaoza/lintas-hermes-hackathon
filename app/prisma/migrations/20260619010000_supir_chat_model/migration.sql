-- Wave 1 / Migration B of BUILD-PLAN-SUPIR-CHAT.md: the model for the standing driver↔ekspedisi
-- thread + the per-ekspedisi Grup armada. Runs AFTER 20260619000000 committed the new ThreadKind
-- values (used below in the partial-index predicates). Hand-authored, additive; `migrate deploy` ONLY.
-- In-app delivery only — no outbound vendor; NO new cron (1.11 gate intact).

-- A driver's OWN messages must be excluded from their unread by id, not by the denormalized name
-- (collisions in a group). NULL for carrier/customer/system senders.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "senderDriverId" TEXT;

-- The Thread row carries SINGLE per-role read cursors (correct for 1:1). A fleet_group needs N
-- driver cursors, so each (thread, driver) read position lives here. The standing 1:1 thread reuses
-- it for uniformity. The carrier keeps Thread.carrierLastReadAt.
CREATE TABLE IF NOT EXISTS "thread_read_cursors" (
  "id"         TEXT NOT NULL,
  "threadId"   TEXT NOT NULL,
  "driverId"   TEXT NOT NULL,
  "lastReadAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "thread_read_cursors_pkey" PRIMARY KEY ("id")
);
-- One cursor per (driver, thread) — the upsert-on-open invariant.
CREATE UNIQUE INDEX IF NOT EXISTS "thread_read_cursors_threadId_driverId_key"
  ON "thread_read_cursors" ("threadId", "driverId");
CREATE INDEX IF NOT EXISTS "thread_read_cursors_threadId_idx"
  ON "thread_read_cursors" ("threadId");

-- Thread uniqueness for the two new kinds (mirrors the M10 / system partial-unique pattern; a
-- concurrent first-open loser gets P2002 and re-finds the winner in getOrCreate). Partial — a full
-- unique can't express it (the other kinds share carrierId across many threads).
-- One standing thread per (carrier, driver):
CREATE UNIQUE INDEX IF NOT EXISTS "thread_driver_standing_unique"
  ON "threads" ("carrierId", "driverId")
  WHERE "kind" = 'driver_standing' AND "driverId" IS NOT NULL;
-- One Grup armada per carrier:
CREATE UNIQUE INDEX IF NOT EXISTS "thread_fleet_group_unique"
  ON "threads" ("carrierId")
  WHERE "kind" = 'fleet_group';
