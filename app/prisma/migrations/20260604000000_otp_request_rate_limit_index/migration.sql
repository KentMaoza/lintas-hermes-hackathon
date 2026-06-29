-- CSO #1 (OTP request rate limit): the OTP request route now counts a number's recent
-- challenges (windowed by createdAt) before sending, to cap WhatsApp-bomb + per-message
-- cost once the real sender lands. Replace the plain (phone) index with the composite
-- (phone, createdAt) that backs BOTH that windowed count and the verify route's
-- newest-unconsumed lookup (findFirst where phone, orderBy createdAt desc). Read-perf
-- only, no behavior change. Hand-authored; apply with `prisma migrate deploy` (NOT
-- `migrate dev`, which would flag the soft-lock partial indexes on "offers"/"shipments"
-- as drift and drop them — see the M3 migration header). Declared in schema.prisma
-- (@@index) so it won't be drift-dropped.

DROP INDEX IF EXISTS "otp_challenges_phone_idx";
CREATE INDEX IF NOT EXISTS "otp_challenges_phone_createdAt_idx" ON "otp_challenges" ("phone", "createdAt");
