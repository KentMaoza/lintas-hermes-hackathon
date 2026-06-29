-- DropIndex
DROP INDEX "offers_orderId_state_idx";

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "dropoffLat" DOUBLE PRECISION,
ADD COLUMN     "dropoffLng" DOUBLE PRECISION,
ADD COLUMN     "dropoffNote" TEXT,
ADD COLUMN     "pickupLat" DOUBLE PRECISION,
ADD COLUMN     "pickupLng" DOUBLE PRECISION,
ADD COLUMN     "pickupNote" TEXT;
