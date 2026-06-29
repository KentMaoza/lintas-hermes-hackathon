-- M9 (DECISIONS 1.5): multi-truck, single-carrier. An order may need N trucks, all
-- from ONE expedition. Additive, backward-compatible (default 1 = today's behavior).
ALTER TABLE "orders" ADD COLUMN "trucksNeeded" INTEGER NOT NULL DEFAULT 1;
