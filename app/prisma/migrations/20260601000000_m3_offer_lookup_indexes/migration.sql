-- M3 (the hinge): operational lookup indexes only — NO domain schema change.
-- Hand-authored; apply with `prisma migrate deploy` (NOT `migrate dev`, which would
-- flag the M0 soft-lock partial index on "offers" as drift and drop it).
--
-- These speed up the dispatcher inbox ("my pending offers") and the per-order
-- cascade walk ("offers for this order, by state"). The soft-lock partial unique
-- index from M0 (offer_active_truck_unique) is the correctness guard and is left
-- untouched.

-- CreateIndex: per-order offer lookup (cascade walk + order timeline)
CREATE INDEX "offers_orderId_state_idx" ON "offers" ("orderId", "state");

-- CreateIndex: dispatcher inbox = a carrier's currently-pending offers
CREATE INDEX "offers_carrier_pending_idx" ON "offers" ("carrierId") WHERE "state" = 'pending';
