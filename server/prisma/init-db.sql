-- Run once against the new RDS database BEFORE (or instead of relying on)
-- `prisma migrate deploy`. The first migration also runs this statement, so
-- this file is only needed if you want to verify PostGIS works up front.
-- On RDS the master user has rds_superuser, which is allowed to create it.
CREATE EXTENSION IF NOT EXISTS postgis;
SELECT postgis_full_version();
