# Book Your Order - backend

Node (ESM) + Express 5 + Sequelize + PostgreSQL. Swagger: `http://localhost:8000/api-docs`

## Run
```
npm install
cp .env.example .env      # DB aur JWT_SECRET bharo
npm run seed              # roles + demo hotel (Hotel Sunrise, menu, 12 tables, 3 logins)
npm run serve
```
Demo logins (seed): owner@hotelsunrise.in / Owner@123, counter@hotelsunrise.in / Counter@123, kitchen@hotelsunrise.in / Kitchen@123

## Flow
- Login `POST /api/auth/login` -> JWT. Har staff API me `Authorization: Bearer <token>`. Hotel hamesha token se aata hai, body se nahi.
- Naya hotel: `POST /api/auth/register-hotel` (owner login ke saath).
- Customer (login nahi): `/api/public/:slug/menu`, `/table/:n?k=`, `/order`, `/alert`. QR ka secret `k` server par check hota hai (`REQUIRE_QR_TOKEN`).
- Order status sirf 3: `placed -> preparing -> served` (`PATCH /api/order/status/:id`).
- Dish `is_available=false` => customer ko "Currently unavailable", aur order bhejne par server 409 deta hai.
- Bill: `POST /api/bill/pay` (guest_id do to us guest ka alag bill, na do to poore table ka). Bill number `YYYY-seq` har hotel ka alag.
- Table khali: `POST /api/table/close/:id`.

## Roles
owner: sab kuch | counter: orders, payment, table close | kitchen: orders, dish availability

## Notes
- `DB_SYNC_ALTER=true` sirf development ke liye. Production me migrations.
- `hotel_masters` table ka naam purane code jaisa hi rakha hai. Naye columns: tax_rate, order_seq, bill_seq.
- Rate limit chhota in-memory hai (public routes). Bade deployment me redis based limiter lagao.

## Notifications, offline orders and location check

- **Retry safe orders**: the phone sends a `request_id` with every order. Sending it again (bad network) returns the same order, never a second one.
- **"Hotel received it"**: when counter/kitchen opens their screen, placed orders get `seen=true`; the customer sees "The hotel has received your order". If not seen for 2 min the customer gets a "Call a waiter" button.
- **Push to staff**: set `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` in `.env` (`npx web-push generate-vapid-keys`, generate your own for production). New order, waiter call, bill request, and an order stuck in "placed" for `STALE_ORDER_MIN` minutes all notify counter/kitchen/owner devices. Push needs the production build served over HTTPS.
- **Location check** (Hotel page, owner): `off` / `warn` (ticket shows "Outside hotel") / `block` (order refused). The phone's location is read only when ordering.
- **Remove order**: `POST /api/order/void/:id` while the order is still "placed". Never billed; customer sees "cancelled by the hotel".
- New DB columns are created by `sync({alter})`; in production add them with a migration.

## Day report (owner)

`GET /api/hotel/reports/day?date=YYYY-MM-DD` (owner login, default today). Screen: `/staff/admin/reports`.
Sales = bills paid on that day. Dish and category sales are before tax and service charge.

A "day" is cut in `BUSINESS_TIMEZONE` (default `Asia/Kolkata`), not in the server's timezone.

## Staff orders, discounts, refunds and passwords

- **Staff order**: `POST /api/order/staff` (counter, owner) for a guest without a phone. Uses the same code as a guest order (`services/ordering.js`).
- **Discounts**: sent with `POST /api/bill/pay` as `discount: { type: "percent" | "flat" | "coupon", value, code, reason }`. It comes off before service charge and tax. The counter can give up to `counter_discount_max` % (default 20, owner changes it on the Offers page). Coupons: `/api/coupon`.
- **Paid bill**: wrong method `PATCH /api/bill/:id/method` (counter: today only), refund `POST /api/bill/:id/refund` (owner), cancel `POST /api/bill/:id/cancel` (owner, only while the table is still open). Refunds are only recorded, no money moves. A refund reduces the sales of the day it was given.
- **Forgot password**: set `SMTP_*` and `PUBLIC_SITE_URL` in `.env` to send emails. Without them, the owner sets staff passwords on the Staff page, and the Super Admin makes a one-time link for an owner.
- **Sign-in limit**: 10 wrong passwords per email (50 per IP) in 15 minutes.

## Production deployment (Render)

**Never run the app, seeds or scripts from a laptop whose `.env` points at the production database** (development mode runs `sync({ alter: true })`).

1. **Environment** (Render dashboard, not a committed file — `.env` is git-ignored; see `.env.example` for every key):
   - `NODE_ENV=production` — the server refuses to start if `JWT_SECRET` is missing / shorter than 32 chars / the example placeholder, if `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` are unset or the old defaults, or if `CORS_ORIGINS` is empty.
   - `JWT_SECRET`, `JWT_REFRESH_SECRET` (different, random, ≥ 32 chars), `CORS_ORIGINS=https://bookyourorder.devtoolshub.co.in`, `BASE_URL`, `PUBLIC_SITE_URL`
   - `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL=true` (certificate verified; `DB_SSL_REJECT_UNAUTHORIZED=false` only for self-signed), `DB_POOL_MAX=10`
   - `DB_SYNC_ALTER=false` (default in production). Production does not call `sequelize.sync()` at all unless `DB_SYNC_ALTER=true` (alters the live schema, logs a warning) or `DB_SYNC=true` (create missing tables/indexes only).
   - `TRUST_PROXY=1`, `BUSINESS_TIMEZONE=Asia/Kolkata`, `UPLOAD_DIR`, optional `VAPID_*`, `SMTP_*`, `ENABLE_API_DOCS` (Swagger `/api-docs` is off in production by default).
2. **Migrations / indexes**: run once per release that adds a file under `migrations/` (each statement is `IF NOT EXISTS`, re-runnable):
   - first run the commented duplicate-check `SELECT`s in `migrations/001_indexes.sql` (unique indexes fail on duplicates), then
   - `npm run db:indexes` (from a Render shell), or `psql "<connection string>" -f migrations/001_indexes.sql` (no `--single-transaction`: `CREATE INDEX CONCURRENTLY` cannot run in a transaction).
   - `npm run db:maintain` — one-off backfills (staff_master.fk_hotel_id nullable, free plan / default order stages for hotels missing them). Not run on boot anymore.
3. **Single instance only**: SSE live updates and rate limits are in memory. Run exactly one instance (no autoscaling) until they move to Redis.
4. **Uploads need a persistent disk**: Render's filesystem is wiped on every deploy. Attach a disk (e.g. mounted at `/var/data`) and set `UPLOAD_DIR=/var/data/uploads`.
5. **Health check path**: `/healthz` (runs `SELECT 1`; 200 `{ ok: true }`, 503 when the DB is unreachable).
6. **Start command**: `npm start` (Node ≥ 20). SIGTERM closes live streams, stops jobs, drains HTTP and closes the DB pool (10 s limit).
7. 5xx responses show a generic message plus `requestId`; search the Render log for that id.

## Razorpay plan payments

Owners pay for a plan from **Staff → Admin → Plan**. Flow: `POST /api/hotel/plans/checkout` creates a Razorpay order (amount always from `plan_master`, never from the browser) → Razorpay Checkout → `POST /api/hotel/plans/verify` checks the signature **and** asks Razorpay that the order is `paid` → plan activates. The webhook activates it too if the browser closes, and is idempotent.

1. Env (Render + local `.env`, never in frontend): `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
2. Razorpay Dashboard → Webhooks → add `https://<api-domain>/api/payments/razorpay/webhook`, events `payment.captured` and `order.paid`, set a secret = `RAZORPAY_WEBHOOK_SECRET`.
3. Dashboard → Payment capture: keep **automatic capture** on.
4. Test with `rzp_test_` keys first; live keys charge real money.
5. If keys are missing, the plan page falls back to the old manual "request upgrade" flow (super admin approves).
