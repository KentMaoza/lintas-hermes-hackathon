-- M1: link a Carrier onboarding draft to the logged-in Account, plus review-gate
-- bookkeeping. Hand-authored delta; apply with `prisma migrate deploy` (NOT
-- `migrate dev`, which would flag the M0 soft-lock partial index as drift).

-- AlterTable
ALTER TABLE "carriers" ADD COLUMN "submittedAt" TIMESTAMP(3);
ALTER TABLE "carriers" ADD COLUMN "rejectionReason" TEXT;
ALTER TABLE "carriers" ADD COLUMN "accountId" TEXT;

-- CreateIndex (one carrier per account)
CREATE UNIQUE INDEX "carriers_accountId_key" ON "carriers"("accountId");
