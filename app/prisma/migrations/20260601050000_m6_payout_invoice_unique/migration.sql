-- M6 slice B: exactly one Payout per invoice. Makes ensurePayoutForInvoice
-- idempotent + race-safe (the worker sweep and an on-demand ops read can't create a
-- duplicate). The unique index also serves the invoiceId lookup, so the old
-- non-unique index is redundant — drop it. Hand-authored; apply with `migrate deploy`.

DROP INDEX IF EXISTS "payouts_invoiceId_idx";
CREATE UNIQUE INDEX "payouts_invoiceId_key" ON "payouts" ("invoiceId");
