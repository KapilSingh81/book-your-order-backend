-- 001_indexes.sql — production indexes (same names as the Sequelize model definitions).
-- Safe to re-run: every statement is IF NOT EXISTS.
-- CONCURRENTLY = no write lock on the table, but it CANNOT run inside a transaction:
--   psql "postgresql://USER:PASSWORD@HOST/DB?sslmode=require" -f migrations/001_indexes.sql   (do NOT pass -1 / --single-transaction)
--   or: npm run db:migrate -- migrations/001_indexes.sql
-- If a CONCURRENTLY build fails it leaves an INVALID index: DROP INDEX CONCURRENTLY "<name>"; then fix and re-run.

-- ---------- order_master ----------
-- Bill -> its orders (report, bill cancel, receipt)
CREATE INDEX CONCURRENTLY IF NOT EXISTS "order_master_fk_bill_id"
    ON "order_master" ("fk_bill_id");

-- Dashboard / reports by date range per hotel
CREATE INDEX CONCURRENTLY IF NOT EXISTS "order_master_hotel_created"
    ON "order_master" ("fk_hotel_id", "createdAt");

-- Stale-order push job (services/push.js): fresh, unbilled, not-yet-notified orders only
CREATE INDEX CONCURRENTLY IF NOT EXISTS "order_master_stale_pending"
    ON "order_master" ("createdAt")
    WHERE "stale_notified_at" IS NULL AND "fk_bill_id" IS NULL AND "is_void" = false;

-- Order number is unique per hotel (hotel_master.order_seq). Check duplicates first, must return 0 rows:
-- SELECT "fk_hotel_id", "order_no", COUNT(*) FROM "order_master" GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "order_master_hotel_order_no_uq"
    ON "order_master" ("fk_hotel_id", "order_no");
-- Optional afterwards (now redundant): DROP INDEX CONCURRENTLY IF EXISTS "order_master_fk_hotel_id_order_no";

-- Idempotent ordering (retry with the same request id). The column is "client_request_id" and Sequelize
-- already defines UNIQUE ("fk_hotel_id", "client_request_id"); NULLs never collide in Postgres, so a partial
-- index is equivalent. Created here only in case the DB is missing it. Duplicates check:
-- SELECT "fk_hotel_id", "client_request_id", COUNT(*) FROM "order_master" WHERE "client_request_id" IS NOT NULL GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "order_master_fk_hotel_id_client_request_id"
    ON "order_master" ("fk_hotel_id", "client_request_id");

-- ---------- bill_master ----------
-- Bill number is unique per hotel ("YYYY-<bill_seq>"). Check duplicates first, must return 0 rows:
-- SELECT "fk_hotel_id", "bill_no", COUNT(*) FROM "bill_master" GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "bill_master_hotel_bill_no_uq"
    ON "bill_master" ("fk_hotel_id", "bill_no");

-- ---------- table_master ----------
-- One live table per number per hotel (deleted tables keep their old number). Check duplicates first:
-- SELECT "fk_hotel_id", "table_number", COUNT(*) FROM "table_master" WHERE "is_deleted" = false GROUP BY 1, 2 HAVING COUNT(*) > 1;
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "table_master_hotel_number_uq"
    ON "table_master" ("fk_hotel_id", "table_number")
    WHERE "is_deleted" = false;

-- ---------- dish_rating ----------
-- Report: ratings given in a date range per hotel
CREATE INDEX CONCURRENTLY IF NOT EXISTS "dish_rating_hotel_updated"
    ON "dish_rating" ("fk_hotel_id", "updatedAt");
