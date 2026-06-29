-- M9 (DECISIONS 1.5): multi-truck, single-carrier. An Offer holds N truck-locks
-- (one row per held truck) instead of just the single representative `Offer.truckId`.
-- Additive + backward-compatible (N=1 = exactly one row, mirroring Offer.truckId).
--
-- Hand-authored; apply with `prisma migrate deploy` (NOT `migrate dev`, which would
-- flag the M0 soft-lock partial index `offer_active_truck_unique` as drift and drop it).
--
-- No unique index here: the soft-lock (invariant #1) is the truck-state
-- `available→pending` conditional flip done in the same transaction as these inserts
-- (offer-repo), and the truck's own state is the authoritative lock. These rows are
-- the RECORD of which trucks an offer holds so release/assign can act on all N.

-- CreateTable
CREATE TABLE "offer_trucks" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "truckId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offer_trucks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex: free/assign all trucks held by an offer
CREATE INDEX "offer_trucks_offerId_idx" ON "offer_trucks"("offerId");

-- CreateIndex: reverse lookup (which offer holds a given truck)
CREATE INDEX "offer_trucks_truckId_idx" ON "offer_trucks"("truckId");
