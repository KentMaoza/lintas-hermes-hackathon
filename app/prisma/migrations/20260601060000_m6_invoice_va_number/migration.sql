-- Persist the open payment reference on the invoice so a reload / repeat payment
-- reuses the existing charge instead of creating a duplicate. Hand-authored;
-- apply with `prisma migrate deploy`.

ALTER TABLE "invoices" ADD COLUMN "collectPaymentRef" TEXT;
