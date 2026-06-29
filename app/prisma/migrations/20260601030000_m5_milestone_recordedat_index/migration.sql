-- M5 review #8: milestone reads always filter by shipmentId and sort by recordedAt
-- desc (getShipmentTimeline, latestMilestoneByShipment, dead-zone/last-known). A
-- composite (shipmentId, recordedAt) index lets Postgres range-scan instead of
-- index-scanning by shipmentId then sorting the matched rows in memory — the cost
-- of which grew with trip length on the hottest (polled) paths.
--
-- The old single-column index is the leftmost prefix of the composite, so it's
-- redundant; drop it. Hand-authored; apply with `prisma migrate deploy`.

DROP INDEX IF EXISTS "milestones_shipmentId_idx";
CREATE INDEX "milestones_shipmentId_recordedAt_idx" ON "milestones" ("shipmentId", "recordedAt");
