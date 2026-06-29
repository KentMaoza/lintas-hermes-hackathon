-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "CarrierStatus" AS ENUM ('draft', 'submitted', 'verified', 'suspended');

-- CreateEnum
CREATE TYPE "DpStatus" AS ENUM ('none', 'paid', 'refunded');

-- CreateEnum
CREATE TYPE "TruckType" AS ENUM ('lowbed', 'tronton', 'fuso', 'dump', 'flatbed', 'tangki', 'trailer_panjang');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('pending', 'verified', 'rejected');

-- CreateEnum
CREATE TYPE "TruckState" AS ENUM ('available', 'pending', 'on_job', 'offline');

-- CreateEnum
CREATE TYPE "RouteType" AS ENUM ('land', 'land_ferry', 'river_barge');

-- CreateEnum
CREATE TYPE "CargoMode" AS ENUM ('unit', 'berat', 'volume', 'panjang', 'curah');

-- CreateEnum
CREATE TYPE "OfferState" AS ENUM ('pending', 'accepted', 'declined', 'timed_out', 'superseded');

-- CreateEnum
CREATE TYPE "OrderState" AS ENUM ('draft', 'sourcing', 'awaiting_acceptance', 'dispatched', 'in_transit', 'delivered', 'settled', 'disputed', 'cancelled');

-- CreateEnum
CREATE TYPE "ShipmentState" AS ENUM ('assigned', 'loading', 'in_transit', 'delivered');

-- CreateEnum
CREATE TYPE "MilestoneType" AS ENUM ('gps_ping', 'town_anchor', 'crossing', 'ferry_handoff', 'exception', 'photo');

-- CreateEnum
CREATE TYPE "InvoiceState" AS ENUM ('issued', 'customer_paid', 'void');

-- CreateEnum
CREATE TYPE "PayoutState" AS ENUM ('pending', 'held', 'paid');

-- CreateEnum
CREATE TYPE "ReputationEventType" AS ENUM ('on_time', 'late', 'milestones_complete', 'data_gap', 'dispute_opened', 'dispute_resolved', 'cancelled_by_carrier');

-- CreateEnum
CREATE TYPE "AccountRole" AS ENUM ('carrier', 'customer');

-- CreateTable
CREATE TABLE "carriers" (
    "id" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "npwp" TEXT,
    "nib" TEXT,
    "payoutBankName" TEXT,
    "payoutBankAcctNo" TEXT,
    "payoutBankAcctName" TEXT,
    "picName" TEXT,
    "picPhone" TEXT,
    "status" "CarrierStatus" NOT NULL DEFAULT 'draft',
    "reputationScore" DOUBLE PRECISION,
    "dpStatus" "DpStatus",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),

    CONSTRAINT "carriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trucks" (
    "id" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "type" "TruckType" NOT NULL,
    "maxTon" DOUBLE PRECISION,
    "bakP" DOUBLE PRECISION,
    "bakL" DOUBLE PRECISION,
    "bakT" DOUBLE PRECISION,
    "plate" TEXT,
    "stnkNo" TEXT,
    "stnkValidUntil" TIMESTAMP(3),
    "stnkPhotoRef" TEXT,
    "nomorRangka" TEXT,
    "enginePhotoRef" TEXT,
    "kirNo" TEXT,
    "kirValidUntil" TIMESTAMP(3),
    "kirPhotoRef" TEXT,
    "bodongRangkaMatchesStnk" BOOLEAN,
    "bodongCheckedBy" TEXT,
    "bodongCheckedAt" TIMESTAMP(3),
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'pending',
    "state" "TruckState" NOT NULL DEFAULT 'offline',
    "currentShipmentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trucks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "ktpNo" TEXT,
    "ktpPhotoRef" TEXT,
    "simType" TEXT,
    "simValidUntil" TIMESTAMP(3),
    "penanggungJawabName" TEXT,
    "penanggungJawabRefCode" TEXT,
    "defaultTruckId" TEXT,
    "joinCode" TEXT,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'pending',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "picName" TEXT,
    "picPhone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "orders" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "originProv" TEXT,
    "originKab" TEXT,
    "originKota" TEXT,
    "originLat" DOUBLE PRECISION,
    "originLng" DOUBLE PRECISION,
    "destProv" TEXT,
    "destKab" TEXT,
    "destKota" TEXT,
    "destLat" DOUBLE PRECISION,
    "destLng" DOUBLE PRECISION,
    "routeType" "RouteType" NOT NULL DEFAULT 'land',
    "distanceKm" DOUBLE PRECISION,
    "cargoDesc" TEXT,
    "cargoMode" "CargoMode",
    "truckClass" TEXT,
    "weightTon" DOUBLE PRECISION,
    "etaMinDays" INTEGER,
    "etaMaxDays" INTEGER,
    "shipDate" TIMESTAMP(3),
    "allInPrice" BIGINT,
    "chosenCarrierId" TEXT,
    "state" "OrderState" NOT NULL DEFAULT 'draft',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL DEFAULT 0,
    "truckId" TEXT,
    "driverId" TEXT,
    "state" "OfferState" NOT NULL DEFAULT 'pending',
    "countdownStartedAt" TIMESTAMP(3),
    "countdownExpiresAt" TIMESTAMP(3),
    "respondedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "truckId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "state" "ShipmentState" NOT NULL DEFAULT 'assigned',
    "pickupFrom" TIMESTAMP(3),
    "pickupTo" TIMESTAMP(3),
    "weighbridgeInPhotoRef" TEXT,
    "weighbridgeInTonnage" DOUBLE PRECISION,
    "weighbridgeInAt" TIMESTAMP(3),
    "podPhotoRef" TEXT,
    "podAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_exceptions" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "milestones" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "type" "MilestoneType" NOT NULL,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "isDeadZone" BOOLEAN NOT NULL DEFAULT false,
    "buffered" BOOLEAN NOT NULL DEFAULT false,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "commissionAmount" BIGINT NOT NULL,
    "carrierPayoutAmount" BIGINT NOT NULL,
    "state" "InvoiceState" NOT NULL DEFAULT 'issued',
    "paymentProviderRef" TEXT,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "state" "PayoutState" NOT NULL DEFAULT 'pending',
    "disbursementRef" TEXT,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reputation_events" (
    "id" TEXT NOT NULL,
    "carrierId" TEXT NOT NULL,
    "orderId" TEXT,
    "type" "ReputationEventType" NOT NULL,
    "delta" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "role" "AccountRole",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLogin" TIMESTAMP(3),

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "otp_challenges" (
    "id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "otp_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "carriers_status_idx" ON "carriers"("status");

-- CreateIndex
CREATE INDEX "trucks_carrierId_idx" ON "trucks"("carrierId");

-- CreateIndex
CREATE INDEX "trucks_state_idx" ON "trucks"("state");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_joinCode_key" ON "drivers"("joinCode");

-- CreateIndex
CREATE INDEX "drivers_carrierId_idx" ON "drivers"("carrierId");

-- CreateIndex
CREATE INDEX "orders_customerId_idx" ON "orders"("customerId");

-- CreateIndex
CREATE INDEX "orders_state_idx" ON "orders"("state");

-- CreateIndex
CREATE INDEX "offers_orderId_idx" ON "offers"("orderId");

-- CreateIndex
CREATE INDEX "offers_carrierId_idx" ON "offers"("carrierId");

-- CreateIndex
CREATE INDEX "offers_truckId_idx" ON "offers"("truckId");

-- CreateIndex
CREATE INDEX "shipments_orderId_idx" ON "shipments"("orderId");

-- CreateIndex
CREATE INDEX "shipments_carrierId_idx" ON "shipments"("carrierId");

-- CreateIndex
CREATE INDEX "shipment_exceptions_shipmentId_idx" ON "shipment_exceptions"("shipmentId");

-- CreateIndex
CREATE INDEX "milestones_shipmentId_idx" ON "milestones"("shipmentId");

-- CreateIndex
CREATE INDEX "invoices_orderId_idx" ON "invoices"("orderId");

-- CreateIndex
CREATE INDEX "invoices_customerId_idx" ON "invoices"("customerId");

-- CreateIndex
CREATE INDEX "payouts_invoiceId_idx" ON "payouts"("invoiceId");

-- CreateIndex
CREATE INDEX "payouts_carrierId_idx" ON "payouts"("carrierId");

-- CreateIndex
CREATE INDEX "reputation_events_carrierId_idx" ON "reputation_events"("carrierId");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_phone_key" ON "accounts"("phone");

-- CreateIndex
CREATE INDEX "otp_challenges_phone_idx" ON "otp_challenges"("phone");

-- INVARIANT #1 (soft-lock): at most one active (pending|accepted) Offer per truck.
-- A partial unique index — Prisma 6 can't express this in the schema, so it lives
-- here. (When future `migrate dev` runs flag this as drift, keep it.)
CREATE UNIQUE INDEX "offer_active_truck_unique" ON "offers" ("truckId") WHERE "state" IN ('pending', 'accepted');
