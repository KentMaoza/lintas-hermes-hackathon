-- Post-M9 hardening Wave 3 (bounded reads before scale): two operational read
-- indexes only — NO domain schema change. Hand-authored; apply with
-- `prisma migrate deploy` (NOT `migrate dev`, which would flag the soft-lock partial
-- indexes on "offers"/"shipments" as drift and drop them — see the M3 migration header).
--
-- Both back queries that already exist; this is read-perf, not behavior:
--   1. orders(originKota, destKota) — the lane-history ETA lookup (M8 `completedLaneTransits`)
--      filters completed orders by (originKota, destKota, state). Only `state` was indexed,
--      so the lane scan widened with order volume; the composite makes it an index scan.
--   2. reputation_events(orderId) — Wave 2 added an orderId guard (recordOrderDeliveryReputation
--      "already scored?") + an anti-join in the reputation reconcile sweep, both filtering by
--      orderId. Only `carrierId` was indexed, so those scanned the log; this backs them.
-- Both declared in schema.prisma (@@index) so they won't be drift-dropped.

CREATE INDEX IF NOT EXISTS "orders_originKota_destKota_idx" ON "orders" ("originKota", "destKota");
CREATE INDEX IF NOT EXISTS "reputation_events_orderId_idx" ON "reputation_events" ("orderId");
