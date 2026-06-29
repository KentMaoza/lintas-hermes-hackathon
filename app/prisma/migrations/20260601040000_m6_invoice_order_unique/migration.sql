-- M6: exactly one settlement Invoice per order. Makes ensureInvoiceForOrder
-- idempotent and race-safe (the worker sweep and an on-demand read can't create a
-- duplicate). The unique index also serves the orderId lookup, so the old
-- non-unique index is redundant — drop it. Hand-authored; apply with `migrate deploy`.

DROP INDEX IF EXISTS "invoices_orderId_idx";
CREATE UNIQUE INDEX "invoices_orderId_key" ON "invoices" ("orderId");
