# FX Trading App Backend (NestJS)

Backend implementation for the FX trading assessment.

## Stack

- NestJS (v11)
- TypeORM
- PostgreSQL
- Redis
- JWT auth
- Helmet security headers
- Global rate limiting (`@nestjs/throttler`)
- Swagger
- SMTP (optional) for OTP emails

## Features Implemented

- User registration with OTP email flow
- OTP verification and JWT issuance
- Login for verified users
- Role-based access (`USER`, `ADMIN`)
- Multi-currency wallets per user (`NGN`, `USD`, `EUR`, `GBP`)
- Wallet funding
- Wallet transfer between users (same currency)
- Currency conversion using live FX rates
- Trade endpoint constrained to NGN pairs
- Transaction history
- Verified idempotency and retry safety for fund/transfer/convert/trade operations
- Pessimistic row locking for wallet balance updates (prevents double-spend race conditions)
- Redis-backed FX rate cache (with in-memory fallback if Redis is disabled)
- Analytics tracking for auth, wallet activity, FX lookups, and trade volume summaries

## Setup

1. Copy env:

```bash
cp .env.example .env
```

2. Set database and JWT settings in `.env`.
   - To enable Redis cache, set `REDIS_ENABLED=true` and Redis connection vars.

3. Install and run:

```bash
npm install
npm run start:dev
```

Run e2e tests:

```bash
npm run test:e2e
```

> e2e tests run against PostgreSQL (not in-memory drivers). Configure `TEST_DATABASE_*` variables or ensure defaults are available.

4. Open Swagger docs:

- http://localhost:3000/docs

## Postman

- API docs: [Postman API Documentation](https://documenter.getpostman.com/view/5765926/2sBXihqCVq)
- Set `otp` after registration (or read OTP from app logs in local dev when SMTP is not configured).

## Environment Variables

See `.env.example` for all keys.

Important keys:

- `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`
- Optional test DB overrides: `TEST_DATABASE_HOST`, `TEST_DATABASE_PORT`, `TEST_DATABASE_NAME`, `TEST_DATABASE_USER`, `TEST_DATABASE_PASSWORD`
- `JWT_SECRET`
- `ADMIN_EMAILS` (comma-separated list, e.g. `admin@example.com,ops@example.com`)
- `THROTTLE_TTL_MS`, `THROTTLE_LIMIT`
- `OTP_TTL_MINUTES`
- `FX_API_URL` (default: `https://open.er-api.com/v6/latest`)
- `FX_CACHE_TTL_SECONDS`
- `REDIS_ENABLED`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_DB`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`

If SMTP is not configured, OTP is logged to app logs for local development.

## API Endpoints

### Auth

- `POST /auth/register`
- `POST /auth/verify`
- `POST /auth/login`

### Wallet (Bearer token required)

- `GET /wallet`
- `POST /wallet/fund`
- `POST /wallet/transfer`
- `POST /wallet/convert`
- `POST /wallet/trade`

> For wallet mutation endpoints, idempotency is supported via `Idempotency-Key` header.


### FX (Bearer token required)

- `GET /fx/rates?base=NGN`

### Transactions (Bearer token required)

- `GET /transactions`

### Analytics (Bearer token required)

- Admin only
- `GET /analytics/activity?limit=50`
- `GET /analytics/trades`


## Key Design Decisions

1. **Wallet model**
   - A dedicated `wallet_balances` table stores one row per user + currency.
   - A unique constraint on `(user_id, currency)` guarantees a single balance ledger per currency.

2. **Concurrency safety**
   - Funding/conversion/trade operations run in DB transactions.
   - Source and destination wallet rows are locked with `pessimistic_write`.
   - This prevents concurrent debits from overspending the same balance.

3. **Precision**
   - Balances and amounts are stored as `decimal(18,4)`.
   - Internal amount arithmetic uses scaled integers (`BigInt`) to reduce floating point drift.

4. **FX resilience**
   - Rates are fetched on-demand from an external API.
   - A short-lived Redis cache (`ioredis`) reduces provider calls.
   - On provider failure, stale cache is used if available.

5. **Idempotency**
    - Supported on wallet mutation endpoints (`fund`, `transfer`, `convert`, `trade`).
   - Client sends a unique key per logical operation using `Idempotency-Key` header.
    - The key is scoped by **user + action + key** (so keys are isolated per user and endpoint intent).
   - For each key, the server stores a hash of the request payload.
    - Behavior:
       1. **First request** → request is processed normally and response is stored.
       2. **Duplicate request (same payload + same key)** → stored response is replayed (no double debit / double credit).
       3. **Same key with different payload** → request is rejected (key misuse).
       4. **Concurrent duplicate while first is still processing** → request is rejected with conflict; client should retry later.
       5. **Failed attempt** → key can be retried with the same payload.

6. **Idempotency architecture**
    - Implemented with controller-level `@Idempotent('action')` + `IdempotencyInterceptor`.
    - Interceptor flow:
   - Resolve key from `Idempotency-Key` header.
       - Build normalized payload hash.
       - `acquire` idempotency record (`PROCESSING | COMPLETED | FAILED`).
       - If `COMPLETED`, replay cached response immediately.
       - If process path, execute business logic and mark record `COMPLETED` with response payload.
       - On error, mark record `FAILED` and propagate the error.
    - This keeps wallet services focused on domain logic, while duplicate/retry handling is centralized and consistent.

7. **Analytics**
   - Activity logs track auth, wallet, fx lookup, and transaction-list actions.
   - Tracking is event-driven (`EventEmitter`) and fire-and-forget from request handlers.
   - Failed analytics writes are logged and do not block core wallet/trade flows.
   - Trade analytics aggregates trade counts/volumes by currency pair.

8. **API hardening**
   - `helmet` is enabled globally for secure HTTP headers.
   - Global throttling is enabled via Nest throttler guard, configurable with `THROTTLE_TTL_MS` and `THROTTLE_LIMIT`.

## Assumptions

- Supported currencies are currently fixed to: `NGN`, `USD`, `EUR`, `GBP`.
- Trade endpoint enforces one side to be `NGN` as required.
- `synchronize: true` is enabled for assessment speed; for production, migrations should be used.
- Users whose email appears in `ADMIN_EMAILS` are created with `ADMIN` role.

## Scale Notes

To support millions of users in production:

- Use managed Redis (cluster/sentinel) and dedicated cache monitoring
- Move OTP and mail sending to background jobs (e.g., BullMQ)
- Add DB read replicas and partition transaction tables
- Add outbox/event-driven audit and analytics pipeline
- Introduce rate source redundancy and circuit breaking
