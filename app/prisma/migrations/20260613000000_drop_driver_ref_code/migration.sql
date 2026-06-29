-- Drop the dead `penanggungJawabRefCode` column from `drivers`.
--
-- The driver "kode referensi" intake field was removed in Wave A (BUILD-PLAN-LINTASJALUR-ALIGN);
-- the column has been unused since: it is excluded from DriverInput / createDriver (always NULL),
-- never read by any live code path, and absent from the shared types, tests, demo, and the design
-- reference. It only created "two codes on a Driver" confusion next to `joinCode` (the distinct,
-- actively-used no-login access token). Hand-authored + applied via `migrate deploy` so the
-- soft-lock partial unique indexes are not drift-touched.
ALTER TABLE "drivers" DROP COLUMN "penanggungJawabRefCode";
