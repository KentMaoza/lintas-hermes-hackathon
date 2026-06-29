-- M2: link a Customer (factory) to the logged-in Account. Hand-authored delta;
-- apply with `prisma migrate deploy` (NOT `migrate dev`, which would flag the M0
-- soft-lock partial index on "offers" as drift and drop it).

-- AlterTable
ALTER TABLE "customers" ADD COLUMN "accountId" TEXT;

-- CreateIndex (one customer per account)
CREATE UNIQUE INDEX "customers_accountId_key" ON "customers"("accountId");
