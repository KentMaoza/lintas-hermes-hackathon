-- Wave 2 (BUILD-PLAN-GABUNG-CARRIER): add 4-side vehicle photo columns to trucks.
-- stnkValidUntil + stnkPhotoRef already exist from the init migration.
-- These photos are optional at submit (D6) — no gate change, no index needed.
ALTER TABLE "trucks" ADD COLUMN "frontPhotoRef" TEXT;
ALTER TABLE "trucks" ADD COLUMN "leftPhotoRef" TEXT;
ALTER TABLE "trucks" ADD COLUMN "rightPhotoRef" TEXT;
ALTER TABLE "trucks" ADD COLUMN "rearPhotoRef" TEXT;
