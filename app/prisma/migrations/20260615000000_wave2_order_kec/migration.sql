-- Wave 2 (BUILD-PLAN-KIRIM-FLOW.md): populate originKab/destKab (existed, never written)
-- and add the new optional kecamatan columns (K3 — cascading prov/kab/kec dropdowns).
-- AddColumn
ALTER TABLE "orders" ADD COLUMN "originKec" TEXT;
-- AddColumn
ALTER TABLE "orders" ADD COLUMN "destKec" TEXT;
