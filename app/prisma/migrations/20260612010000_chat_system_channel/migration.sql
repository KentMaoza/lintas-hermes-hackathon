-- Slice 0 of BUILD-PLAN-CHAT-WHATSAPP.md (part 2): make the Thread table fit a per-carrier system
-- channel + give Message an idempotency key. Hand-authored, additive; `prisma migrate deploy` ONLY.
-- Runs AFTER 20260612000000 committed the new 'system' enum value (it is used below in the partial
-- index predicate). In-app delivery ONLY — no outbound vendor; NO new cron (1.11 gate intact).

-- A per-carrier "Lintas" system thread has NO order → orderId must be nullable (it was NOT NULL for
-- the two M10 order-bounded kinds). carrierId stays NOT NULL (the channel is per-carrier).
ALTER TABLE "threads" ALTER COLUMN "orderId" DROP NOT NULL;

-- Exactly ONE 'system' thread per carrier (mirrors the M10 partial-unique pattern; a concurrent
-- first-open loser gets P2002 and re-finds the winner in getOrCreateSystemThread). Partial (a full
-- unique can't express it: the order-bounded kinds share carrierId across many threads).
CREATE UNIQUE INDEX IF NOT EXISTS "thread_system_carrier_unique"
  ON "threads" ("carrierId") WHERE "kind" = 'system';

-- Per-event idempotency for system posts: events fire from BOTH in-request paths AND retrying
-- webhooks/sweeps, so the same (carrier, event, ref) must post at most once. A normal unique index
-- over a NULLABLE column — Postgres treats NULLs as distinct, so user messages (dedupKey NULL) are
-- unconstrained while system messages (dedupKey set) are globally unique. Name matches Prisma's
-- default for `@unique` on Message.dedupKey so `migrate`/`validate` sees no drift.
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "dedupKey" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "messages_dedupKey_key" ON "messages" ("dedupKey");
