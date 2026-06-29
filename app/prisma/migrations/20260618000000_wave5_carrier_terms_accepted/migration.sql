-- Wave 5: carrier terms-accepted gate (D5; BUILD-PLAN-GABUNG-CARRIER)
-- Nullable: existing carriers have not yet ticked the checkbox; submitForReview
-- now gates on this being non-null (readyToSubmit.termsAccepted).
ALTER TABLE "carriers" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3);
