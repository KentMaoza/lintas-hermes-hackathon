-- Monitoring (BUILD-PLAN-MONITORING Item 3): the worker health heartbeat table.
-- Hand-authored, additive only; apply with `prisma migrate deploy` (NOT `migrate dev`, which would
-- flag the soft-lock partial unique indexes on "offers"/"shipments" as drift and DROP them — see
-- the M3 migration header). Adds only ONE new ops table.
--
--   worker_heartbeats — one row per sweep queue; "lastRunAt" is refreshed when that sweep
--                       completes. Read by GET /api/health to detect a stalled worker (the offer
--                       sweep is the time-critical one). No domain data, no FK, no PII.

CREATE TABLE IF NOT EXISTS "worker_heartbeats" (
  "queue"     TEXT NOT NULL,
  "lastRunAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("queue")
);
