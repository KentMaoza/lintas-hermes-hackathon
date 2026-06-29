-- Account identity: capture the PIC's name + company once, right after the first OTP login
-- (role-agnostic). Additive + nullable (backward-compatible — existing accounts stay null
-- until they complete the post-OTP "siapa kamu?" step). Hand-authored; apply with
-- `prisma migrate deploy` (NOT `migrate dev`, which would flag the soft-lock partial indexes
-- on "offers"/"shipments" as drift and drop them — see the M3 migration header).

ALTER TABLE "accounts" ADD COLUMN "name" TEXT;
ALTER TABLE "accounts" ADD COLUMN "companyName" TEXT;
