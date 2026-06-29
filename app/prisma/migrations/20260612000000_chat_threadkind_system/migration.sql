-- Slice 0 of BUILD-PLAN-CHAT-WHATSAPP.md: the pinned "Lintas" system/notification channel reuses
-- the M10 Thread/Message tables with a 3rd ThreadKind. Hand-authored, additive; apply with
-- `prisma migrate deploy` (NOT `migrate dev`, which would flag + DROP the soft-lock partial unique
-- indexes on offers/shipments + the M10 thread partial indexes).
--
-- This migration ONLY adds the enum value. It is deliberately SEPARATE from 20260612010000 (which
-- USES the value in a partial index `WHERE kind='system'`): Postgres forbids using a newly-added
-- enum value in the SAME transaction that adds it, and Prisma applies each migration in its own
-- transaction — so the value is committed here before the next migration references it.

ALTER TYPE "ThreadKind" ADD VALUE IF NOT EXISTS 'system';
