-- M3 review fix #1: driver soft-lock. At most one ACTIVE shipment per driver,
-- mirroring the Offer truck soft-lock. Without this, a carrier with 2 trucks +
-- 1 driver could accept two concurrent offers assigning the same driver to both.
-- Hand-authored; apply with `prisma migrate deploy` (NOT `migrate dev`, which
-- would flag the M0 offer soft-lock partial index as drift and drop it).

-- CreateIndex: driverId lookup (also backs the dispatcher "busy drivers" filter)
CREATE INDEX "shipments_driverId_idx" ON "shipments" ("driverId");

-- CreateIndex: partial unique — one active shipment per driver. 'delivered'
-- shipments are terminal and don't count, so a driver can take new work after.
CREATE UNIQUE INDEX "shipment_active_driver_unique" ON "shipments" ("driverId")
  WHERE "state" IN ('assigned', 'loading', 'in_transit');
