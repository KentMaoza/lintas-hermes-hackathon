-- Hermes/NVIDIA/Stripe hackathon sidecar audit.
-- Backend-only, additive, no UI path, no production settlement change:
-- Stripe Projects procurement is deliberately separate from invoices/payouts (1.6 stays gated).

CREATE TABLE IF NOT EXISTS "agent_runs" (
  "id"          TEXT NOT NULL,
  "operator"    TEXT NOT NULL DEFAULT 'hermes',
  "runtime"     TEXT NOT NULL DEFAULT 'nemoclaw',
  "model"       TEXT,
  "orderId"     TEXT,
  "routeLabel"  TEXT,
  "status"      TEXT NOT NULL DEFAULT 'running',
  "summary"     TEXT,
  "startedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "agent_runs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "agent_runs_orderId_idx" ON "agent_runs"("orderId");

CREATE TABLE IF NOT EXISTS "agent_actions" (
  "id"            TEXT NOT NULL,
  "runId"         TEXT NOT NULL,
  "toolName"      TEXT NOT NULL,
  "status"        TEXT NOT NULL,
  "provider"      TEXT,
  "providerRef"   TEXT,
  "orderId"       TEXT,
  "carrierId"     TEXT,
  "amountRupiah"  BIGINT,
  "inputSummary"  TEXT,
  "outputSummary" TEXT,
  "errorCode"     TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_actions_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "agent_actions_runId_idx" ON "agent_actions"("runId");
CREATE INDEX IF NOT EXISTS "agent_actions_orderId_idx" ON "agent_actions"("orderId");

CREATE TABLE IF NOT EXISTS "agent_budget_events" (
  "id"           TEXT NOT NULL,
  "runId"        TEXT,
  "provider"     TEXT NOT NULL,
  "purpose"      TEXT NOT NULL,
  "amountRupiah" BIGINT NOT NULL,
  "status"       TEXT NOT NULL,
  "providerRef"  TEXT,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "agent_budget_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "agent_budget_events_runId_idx" ON "agent_budget_events"("runId");
