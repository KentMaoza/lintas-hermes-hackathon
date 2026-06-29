-- Wave 1 / Migration C of BUILD-PLAN-SUPIR-CHAT.md (D-SUPIR-5): FOLD every legacy per-shipment
-- carrier_driver thread's history into the standing (carrierId, driverId) thread, then retire the
-- legacy rows. Decided by the low-literacy principle: in the WhatsApp mental model a conversation
-- never disappears and one driver = ONE continuous chat. Runs AFTER Migrations A+B.
--
-- Idempotent: every step is scoped to surviving kind='carrier_driver' threads, which step 5 deletes,
-- so a re-run (or a fresh DB with none) is a no-op. The whole file is one transaction (DML only —
-- no ALTER TYPE here), so a crash rolls back cleanly. Hand-authored; `prisma migrate deploy` ONLY.
-- Soft refs (no FKs, §0) — nothing points at a legacy thread once its messages + calls are moved.
--
-- Ids are SQL-generated and opaque (never parsed): 'thr_'/'trc_' + 12 hex from md5(random()) — the
-- hex-vs-base32 alphabet differs from genId() but is acceptable (ids are not interpreted anywhere).

-- 1. CREATE the missing standing thread per distinct (carrierId, driverId), carrying the carrier's
--    read position (MAX) and the conversation's age (MIN createdAt). NOT EXISTS skips any standing
--    thread already created lazily by the app or by a prior run (idempotent).
INSERT INTO "threads" ("id", "kind", "carrierId", "driverId", "carrierLastReadAt", "createdAt")
SELECT 'thr_' || substr(md5(random()::text || clock_timestamp()::text), 1, 12),
       'driver_standing', legacy."carrierId", legacy."driverId",
       MAX(legacy."carrierLastReadAt"), MIN(legacy."createdAt")
FROM "threads" legacy
WHERE legacy."kind" = 'carrier_driver' AND legacy."driverId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "threads" s
    WHERE s."kind" = 'driver_standing'
      AND s."carrierId" = legacy."carrierId" AND s."driverId" = legacy."driverId"
  )
GROUP BY legacy."carrierId", legacy."driverId";

-- 2a. Backfill senderDriverId on the legacy DRIVER messages (before re-parenting, while they still
--     point at the legacy thread that names the driver). Lets a folded driver message be excluded
--     from that driver's own unread by id (uniform with the group rule).
UPDATE "messages" m
SET "senderDriverId" = legacy."driverId"
FROM "threads" legacy
WHERE legacy."kind" = 'carrier_driver'
  AND m."threadId" = legacy."id"
  AND m."senderRole" = 'driver'
  AND m."senderDriverId" IS NULL;

-- 2b. RE-PARENT messages legacy → standing (join on the relationship). Messages from multiple old
--     shipments interleave by their own sentAt — chronologically correct in the merged conversation.
UPDATE "messages" m
SET "threadId" = s."id"
FROM "threads" legacy
JOIN "threads" s
  ON s."kind" = 'driver_standing'
 AND s."carrierId" = legacy."carrierId"
 AND s."driverId" = legacy."driverId"
WHERE legacy."kind" = 'carrier_driver'
  AND m."threadId" = legacy."id";

-- 3. RE-PARENT call_logs the same way — else the inline "📞 N mnt" history vanishes from the
--    conversation. The stored Agora `channel` string keeps its old value (historical metadata only,
--    never re-joined); `kind` likewise stays as-is (a denormalized historical copy).
UPDATE "call_logs" c
SET "threadId" = s."id"
FROM "threads" legacy
JOIN "threads" s
  ON s."kind" = 'driver_standing'
 AND s."carrierId" = legacy."carrierId"
 AND s."driverId" = legacy."driverId"
WHERE legacy."kind" = 'carrier_driver'
  AND c."threadId" = legacy."id";

-- 4. SEED the per-driver read cursor from the legacy maxima — D-SUPIR-5's NO-FALSE-UNREAD rule (a
--    sudden "27 belum dibaca" would alarm exactly these users). Only when a real read position
--    exists (NULL = never read = legitimately unread, no cursor seeded). ON CONFLICT = idempotent.
INSERT INTO "thread_read_cursors" ("id", "threadId", "driverId", "lastReadAt")
SELECT 'trc_' || substr(md5(random()::text || clock_timestamp()::text), 1, 12),
       s."id", s."driverId", MAX(legacy."driverLastReadAt")
FROM "threads" s
JOIN "threads" legacy
  ON legacy."kind" = 'carrier_driver'
 AND legacy."carrierId" = s."carrierId"
 AND legacy."driverId" = s."driverId"
WHERE s."kind" = 'driver_standing'
  AND legacy."driverLastReadAt" IS NOT NULL
GROUP BY s."id", s."driverId"
ON CONFLICT ("threadId", "driverId") DO NOTHING;

-- 5. DELETE the emptied legacy thread rows. Nothing references them after 1–4 (soft refs).
DELETE FROM "threads" WHERE "kind" = 'carrier_driver';
