# Maaida

Algerian homemade-food marketplace. Phase 1 foundation.

Stack: React 19 + TypeScript + Vite, Hono on a Cloudflare Worker, D1 SQLite,
Miniflare for local tests, Bun for scripts. Freebuff auth stays available for
sign-in and for bootstrapping the first admin.

## Start and check

```sh
bun install
bun run dev
bun test
bun run typecheck
bun run build
```

Open the URL printed by Vite. The server binds to `0.0.0.0` and runs the
Worker with a local D1 database.

## Sign-in

- **Email or phone + password** (prototype): register and sign in with an
  email address or a phone number and a password of at least 8 characters.
  No SMS is sent, so phone sign-in is password-only in the prototype. Passwords
  use PBKDF2-SHA256. Sessions use an HttpOnly cookie and a hashed token in D1.
- **Freebuff auth** (optional): activates when `FREEBUFF_CLIENT_ID` and
  `APP_ORIGIN` are set (Sites injects them on deploy). A Freebuff user gets a
  local user row keyed by `freebuff_sub`.

## First admin (bootstrap)

Set the environment variable `ADMIN_FREEBUFF_SUB` to the Freebuff user ID
(`sub`) of the first administrator. Copy `.dev.vars.example` to `.dev.vars`
for local use, or set it in the Worker environment for deploy.

Where to find your Freebuff user ID:

1. Sign in with Freebuff (locally or on the deployed site).
2. Read `freebuffId` in `GET /api/auth/session` or `GET /auth/freebuff/session`.
3. In the app, sign in with Freebuff and read the "Freebuff ID" shown in the
   header.

When that Freebuff user uses the app, `ADMIN_FREEBUFF_SUB` gives them the
`admin` role. No other Freebuff user gets admin.

## Database

D1 SQLite with numbered migrations in `src/worker/migrations.ts` and a
`schema_migrations` table. Migrations apply automatically on the first
request to an API route. Add new migrations with a new version number; do not
edit old ones. Tables: `schema_migrations`, `users`, `roles`, `user_roles`,
`sessions`, `producer_profiles`, `business_profiles`, `driver_profiles`,
`categories`, `settings`, `audit_logs`.

Seeded data: roles `admin`, `producer`, `business`, `driver`, `customer`;
default categories with Arabic, French and English names; initial
`platform_fee_percent` setting of `5` (admins change it in Settings). The code
never hardcodes the fee.

## Pricing

`src/shared/pricing.ts` is the tested pricing service:

- Customer price = producer price × (1 + fee percent / 100), rounded up to the
  whole dinar. The platform fee is the difference.
- Delivery fee = zone base fee + fee per pickup stop.
- Order total = customer price + delivery fee.

The fee percent comes from the `settings` table. `POST /api/pricing/quote`
returns a breakdown with the current fee.

## API overview

Public: `GET /api/health`, `GET /api/config`, `GET /api/categories`,
`POST /api/pricing/quote`, `POST /api/auth/register`, `POST /api/auth/login`,
`POST /api/auth/logout`, `GET /api/auth/session`.

Signed-in user: `GET /api/profile`, `PUT /api/profile/:kind`
(`producer`, `business`, `driver`). New profiles start as `pending`.

Admin: `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id`,
`GET /api/admin/profiles`, `POST /api/admin/profiles/:kind/:userId/review`,
`GET/POST/PATCH/DELETE /api/admin/categories`,
`GET /api/admin/settings`, `PUT /api/admin/settings/fee`,
`GET /api/admin/audit-logs`.

Every mutation checks the request origin. Each API response is private and
not cached. Admin actions and profile changes write to `audit_logs`.

## Interface

- App shell with navigation, language switch (Arabic, French, English) and
  dark mode. Arabic uses right-to-left layout.
- Pages: home, sign in, sign up, profile submission, and admin pages for
  users, profile verification, categories, fee settings and audit log.
- Design tokens live in `src/client/style.css`.

## Not in Phase 1

Products, orders, carts, payments, delivery zones, image uploads, recurring
orders, notifications and agreement versions are Phase 2 or later. The notes
feature was removed.
