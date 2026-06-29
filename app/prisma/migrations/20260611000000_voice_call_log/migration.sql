-- Voice calling (BUILD-PLAN-VOICE-CALLING §4): in-app voice call HISTORY metadata. Hand-authored,
-- additive only; apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag the
-- soft-lock + thread partial unique indexes as drift and DROP them). Adds ONE new table (call_logs)
-- + its two indexes; references nothing existing (threadId is the soft-ref to the M10 thread = the
-- Agora channel). Call METADATA ONLY — NO audio/recording column (D5/PDP: calls are never recorded).

CREATE TABLE IF NOT EXISTS "call_logs" (
  "id"          TEXT NOT NULL,
  "threadId"    TEXT NOT NULL,
  "kind"        TEXT NOT NULL,
  "callerRole"  TEXT NOT NULL,
  "callerName"  TEXT NOT NULL,
  "calleeRole"  TEXT NOT NULL,
  "calleeName"  TEXT NOT NULL,
  "channel"     TEXT NOT NULL,
  "state"       TEXT NOT NULL DEFAULT 'ringing',
  "startedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredAt"  TIMESTAMP(3),
  "endedAt"     TIMESTAMP(3),
  "durationSec" INTEGER,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "call_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "call_logs_threadId_startedAt_idx" ON "call_logs" ("threadId", "startedAt");
CREATE INDEX IF NOT EXISTS "call_logs_state_idx" ON "call_logs" ("state");
