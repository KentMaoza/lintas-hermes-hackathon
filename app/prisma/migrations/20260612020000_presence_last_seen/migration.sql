-- Slice 3 of BUILD-PLAN-CHAT-WHATSAPP.md: coarse presence (carrier<->customer). Hand-authored,
-- additive (two nullable columns, no index needed for the per-conversation read); apply with
-- `prisma migrate deploy` (NOT `migrate dev`, which drift-drops the soft-lock partial unique indexes).
-- A throttled server-now heartbeat (the existing 4s incoming-call poll) writes these; the read derives
-- a coarse bucket on read. No vendor, no new cron. Driver presence is deferred (no column this slice).

ALTER TABLE "carriers"  ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);
ALTER TABLE "customers" ADD COLUMN IF NOT EXISTS "lastSeenAt" TIMESTAMP(3);
