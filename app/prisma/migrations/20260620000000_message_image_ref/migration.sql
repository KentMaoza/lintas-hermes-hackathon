-- A3: optional image attachment on a chat message (stub://chat/... in the stub phase; a real
-- storage URL once S3 is wired). Additive nullable column — no backfill, no index needed.
ALTER TABLE "messages" ADD COLUMN "imageRef" TEXT;
