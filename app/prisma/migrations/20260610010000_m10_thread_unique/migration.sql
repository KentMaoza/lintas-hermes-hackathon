-- M10 review fix: one thread per shipment (carrier↔driver) / per order (carrier↔customer). The
-- repo's getOrCreate is find-before-create, so under a concurrent first-open it could insert a
-- duplicate; these PARTIAL UNIQUE INDEXES make "one thread" a DB invariant (the loser gets P2002
-- and re-finds the winner — handled in messaging-repo). Partial (a full unique can't express it:
-- carrier_customer threads share shipmentId=null). Hand-authored; apply with `prisma migrate deploy`
-- (NOT `migrate dev`, which would drop the soft-lock partial indexes — see the M3 migration header).

CREATE UNIQUE INDEX IF NOT EXISTS "thread_driver_shipment_unique"
  ON "threads" ("shipmentId") WHERE "kind" = 'carrier_driver' AND "shipmentId" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "thread_customer_order_unique"
  ON "threads" ("orderId") WHERE "kind" = 'carrier_customer';
