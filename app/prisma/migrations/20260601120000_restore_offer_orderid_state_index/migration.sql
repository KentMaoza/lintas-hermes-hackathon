-- Restore the per-order offer lookup index that the prior auto-generated
-- `add_order_pickup_point` migration spuriously DROPPED. That index was created in
-- `20260601000000_m3_offer_lookup_indexes` via raw SQL but was never mirrored in
-- schema.prisma, so `prisma migrate dev` treated it as drift and emitted a DROP.
--
-- It is now declared in schema.prisma (`@@index([orderId, state])` on Offer), so this
-- restores the DB to match and the drift won't recur. Hand-authored; apply with
-- `prisma migrate deploy` (the project convention — NOT `migrate dev`, which also
-- mis-handles the soft-lock partial indexes; see the M3 migration header).
CREATE INDEX IF NOT EXISTS "offers_orderId_state_idx" ON "offers" ("orderId", "state");
