# GreenBasket Server

Backend API for **GreenBasket – Smart Grocery Marketplace & Delivery System** (Assignment 10, Category 07).

## Purpose

REST API for GreenBasket: customers order groceries from local stores, store managers run their
store's products and orders, and administrators oversee the platform.

**Current status – Phase 2 (backend foundation):** database models for every entity, secure
authentication (JWT access/refresh + Google), role-based authorization, profile endpoints,
request validation and security middleware. Store/product/cart/order/payment endpoints, dashboards
and the AI assistant are built in later phases.

## Tech Stack

- Node.js 20+, Express 5, TypeScript (strict)
- MongoDB Atlas + Mongoose 9
- Zod 4 (environment and request validation)
- Custom JWT auth (jsonwebtoken) + Google Identity Services (google-auth-library)
- Vitest + Supertest + mongodb-memory-server (tests)

## Key Features (Phase 2)

- **Auth:** register, login, logout, logout from all devices, refresh-token rotation, change
  password, password reset by email, Google sign-in.
- **Sessions:** tokens live in `httpOnly` cookies. Each login creates a database-backed session.
  Refresh tokens are stored only as SHA-256 hashes and rotate on every refresh. Reusing an old refresh
  token revokes all of the user's sessions. Logout ends the session immediately, even if the
  access token has not expired yet.
- **Roles:** `admin`, `manager` (Store Manager) and `customer`. Users can only self-register as
  customer or manager; admins come from the seed script. The role is read from the database on
  every request, never trusted from the token.
- **Account status:** deactivated accounts cannot log in, refresh, or use existing sessions.
- **Security:** Helmet, CORS allow-list, rate limiting (stricter on credential endpoints), Zod
  validation with unknown-field rejection, NoSQL-operator/prototype-pollution input sanitizing,
  body size limits, `Cache-Control: no-store` on private routes, bcrypt password hashing,
  timing-safe login, and no secrets or request bodies in logs.

## Key Features (Phase 3: catalog)

- **Stores:** admins create stores, assign/unassign an active Store Manager (one store per
  manager) and activate or deactivate stores. A manager can only read and edit the
  presentational details of their own store; the store is always resolved from the session,
  never from an ID sent by the browser.
- **Categories:** admin-only CRUD with unique, auto-generated slugs. A category that still has
  products cannot be deleted (`409 CATEGORY_IN_USE`); deactivate it instead.
- **Products:** managers create, edit and delete products of their own store only. `store`,
  `createdBy`, `slug`, `finalPrice` and `discountPercent` are never accepted from the client;
  the final price and discount percentage are computed and stored by the server.
- **Catalog queries:** search (name and description, regex-escaped), category (slug or ID),
  store, price range on the final price, availability, discounted, featured, sorting
  (`newest`, `price_asc`, `price_desc`, `name_asc`, `name_desc`, `discount_desc`) and
  pagination (`page`, `limit` up to 50) with `meta`. Public listings only show active products
  from active stores and categories.
- **Image upload (Cloudinary):** server-side only. Requires an admin or manager session (a
  manager needs an active store), one file of at most 5 MB, JPEG/PNG/WebP/AVIF checked by MIME
  type and by the file's own bytes, and a separate rate limit. Images that are removed from a
  product, or belong to a deleted product, are deleted from Cloudinary when no other product
  still uses them. Without Cloudinary credentials the endpoint answers
  `503 UPLOADS_NOT_CONFIGURED` and nothing is faked.

## Payments (COD, SSLCommerz, Stripe Test Mode)

Cash on Delivery and SSLCommerz keep their existing behavior. Stripe is an additional online
option for local testing when SSLCommerz credentials are unavailable.

- Checkout creates an unpaid `Order` and `Payment` from the authoritative cart. Product prices,
  discount, delivery charge, and total are always recalculated on the server; no client price is
  accepted. Stock is reserved at checkout.
- `POST /api/v1/customer/orders/checkout` with `paymentMethod: "stripe"` creates a Stripe Checkout
  Session on the server and returns its hosted `gatewayUrl`. The browser redirect is never treated
  as proof of payment.
- `GET /api/v1/payments/options` returns availability booleans only (`cod`, `sslcommerz`, `stripe`).
  No secret, key, or gateway URL is included in the response.
- `POST /api/v1/payments/stripe/webhook` uses `express.raw()` and verifies the exact raw body with
  `STRIPE_WEBHOOK_SECRET` before processing. Invalid signatures are rejected with 400.
- Verified `checkout.session.completed` / `checkout.session.async_payment_succeeded` events mark
  the payment and order paid and clear the cart. Pending sessions leave the order unpaid.
  Expired, cancelled, and async-failed sessions mark the payment failed/cancelled, cancel the order,
  and restore the reserved stock once, even when duplicate events arrive at the same time.
- Cancelling an order also closes its open Stripe Checkout page. If a payment still arrives for a
  cancelled order, the order stays cancelled and the payment is refunded in full, once
  (`refundStatus`: `pending` → `refunded`). A refund that cannot be completed is logged and stored as
  `refundStatus: "manual_review"`; find these with `{ refundStatus: "manual_review" }` on payments
  and refund them from the Stripe Dashboard.
- GreenBasket never receives or stores card details; payment happens on Stripe's hosted Checkout.

### Configure Stripe Test Mode locally

1. Set `STRIPE_SECRET_KEY` to a **test secret key** (`sk_test_...`), `STRIPE_WEBHOOK_SECRET` to
   the webhook signing secret (`whsec_...`), and `STRIPE_CURRENCY` to `BDT` (default) or `USD`.
   Live keys are intentionally rejected. Keys stay in `.env` (never `.env.example`, source code,
   Git, or the client bundle).
2. For local webhooks, run the Stripe CLI in a separate terminal:

   ```bash
   stripe listen --forward-to localhost:5000/api/v1/payments/stripe/webhook
   ```

   Copy the `whsec_...` value printed by the CLI into `STRIPE_WEBHOOK_SECRET`.

3. Instead of the CLI, the Stripe Dashboard can add an endpoint at
   `https://your-api.example.com/api/v1/payments/stripe/webhook` and subscribe to
   `checkout.session.completed`, `checkout.session.async_payment_succeeded`,
   `checkout.session.async_payment_failed`, `checkout.session.expired`, `refund.updated`, and
   `refund.failed`. The signing secret is shown on the endpoint's detail page.
4. Complete test payments with Stripe's official test cards
   (https://docs.stripe.com/testing#cards), for example `4242 4242 4242 4242` with any future
   expiry and any CVC. Never use a real card.

To test against an isolated database, run `npm run dev:stripe-test` instead of `npm run dev`. It uses
the `greenbasket_stripe_test` database on the same cluster and refuses to start if it is connected to
any other database name.

If any Stripe variable is missing or invalid, Stripe is hidden from the checkout options and its
checkout request returns 503 without creating an order.

## Getting Started

```bash
npm install
cp .env.example .env      # then fill in real values
npm run dev               # http://localhost:5000
```

Create the administrator account (reads `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`):

```bash
npm run seed:admin
```

Optionally load a demo catalog (6 categories, 3 stores with Store Managers, 23 products).
It refuses to run in production and is safe to re-run. The managers sign in as
`manager.<store>@example.com` with `DEMO_MANAGER_PASSWORD`:

```bash
DEMO_MANAGER_PASSWORD="choose-a-strong-password" npm run seed:demo
```

## Scripts

| Script                    | Purpose                                                             |
| ------------------------- | ------------------------------------------------------------------- |
| `npm run dev`             | Dev server with watch mode                                          |
| `npm run build`           | Compile TypeScript to `dist/`                                       |
| `npm run start`           | Run the compiled server                                             |
| `npm run lint`            | ESLint                                                              |
| `npm run typecheck`       | Type-check source and tests                                         |
| `npm run format`          | Format with Prettier (`format:check` to verify)                     |
| `npm test`                | Unit + integration tests (in-memory MongoDB)                        |
| `npm run test:atlas`      | Integration tests against the Atlas cluster in `.env` (isolated DB) |
| `npm run seed:admin`      | Create the admin account                                            |
| `npm run seed:demo`       | Load the demo catalog (never in production)                         |
| `npm run db:sync-indexes` | Build/sync all declared MongoDB indexes                             |

## API (v1)

All responses use `{ success, message, data?, meta? }`. Errors use
`{ success: false, message, code, details? }`.

| Method | Path                              | Access         | Description                                |
| ------ | --------------------------------- | -------------- | ------------------------------------------ |
| GET    | `/api/v1/health`                  | Public         | Service and database status                |
| GET    | `/api/v1/payments/options`        | Public         | Available payment methods (booleans only)  |
| POST   | `/api/v1/payments/stripe/webhook` | Public         | Verified Stripe Test Mode webhook          |
| POST   | `/api/v1/auth/register`           | Public         | Create a customer or store-manager account |
| POST   | `/api/v1/auth/login`              | Public         | Sign in; sets session cookies              |
| POST   | `/api/v1/auth/google`             | Public         | Sign in / sign up with a Google ID token   |
| POST   | `/api/v1/auth/refresh`            | Refresh cookie | Rotate the refresh token, new access token |
| POST   | `/api/v1/auth/logout`             | Public         | End the current session and clear cookies  |
| POST   | `/api/v1/auth/logout-all`         | Signed in      | End every session of the user              |
| GET    | `/api/v1/auth/me`                 | Signed in      | Current user                               |
| POST   | `/api/v1/auth/forgot-password`    | Public         | Email a reset link (needs SMTP)            |
| POST   | `/api/v1/auth/reset-password`     | Public         | Set a new password with a reset token      |
| PATCH  | `/api/v1/auth/change-password`    | Signed in      | Change password; signs out other devices   |
| GET    | `/api/v1/users/me`                | Signed in      | Own profile                                |
| PATCH  | `/api/v1/users/me`                | Signed in      | Update name, photo URL, phone, address     |
| GET    | `/api/v1/admin`                   | Admin          | Admin route group (access scope)           |
| GET    | `/api/v1/manager`                 | Store Manager  | Manager route group (assigned store)       |
| GET    | `/api/v1/customer`                | Customer       | Customer route group (access scope)        |

### Catalog (Phase 3)

Public catalog responses are cacheable for 30 seconds; everything else is `no-store`.

| Method | Path                                       | Access        | Description                                   |
| ------ | ------------------------------------------ | ------------- | --------------------------------------------- |
| GET    | `/api/v1/products`                         | Public        | Search, filter, sort and paginate products    |
| GET    | `/api/v1/products/featured`                | Public        | Featured products (`limit` 1-24)              |
| GET    | `/api/v1/products/offers`                  | Public        | Discounted products, biggest discount first   |
| GET    | `/api/v1/products/:id`                     | Public        | Product details                               |
| GET    | `/api/v1/categories`                       | Public        | Active categories with product counts         |
| GET    | `/api/v1/categories/:idOrSlug`             | Public        | One active category                           |
| GET    | `/api/v1/stores`                           | Public        | Active stores                                 |
| GET    | `/api/v1/stores/:id`                       | Public        | One active store                              |
| GET    | `/api/v1/stores/:id/products`              | Public        | Products of one store (same filters)          |
| GET    | `/api/v1/admin/stores`                     | Admin         | All stores with manager, filters and paging   |
| POST   | `/api/v1/admin/stores`                     | Admin         | Create a store, optionally assign a manager   |
| GET    | `/api/v1/admin/stores/assignable-managers` | Admin         | Active managers without a store               |
| GET    | `/api/v1/admin/stores/:id`                 | Admin         | One store                                     |
| PATCH  | `/api/v1/admin/stores/:id`                 | Admin         | Edit, (un)assign manager, activate/deactivate |
| GET    | `/api/v1/admin/categories`                 | Admin         | All categories                                |
| POST   | `/api/v1/admin/categories`                 | Admin         | Create a category                             |
| GET    | `/api/v1/admin/categories/:id`             | Admin         | One category                                  |
| PATCH  | `/api/v1/admin/categories/:id`             | Admin         | Edit a category                               |
| DELETE | `/api/v1/admin/categories/:id`             | Admin         | Delete an unused category                     |
| GET    | `/api/v1/manager/store`                    | Store Manager | Own store                                     |
| PATCH  | `/api/v1/manager/store`                    | Store Manager | Edit own store details                        |
| GET    | `/api/v1/manager/products`                 | Store Manager | Own store's products (incl. inactive)         |
| POST   | `/api/v1/manager/products`                 | Store Manager | Create a product in own store                 |
| GET    | `/api/v1/manager/products/:id`             | Store Manager | One own product                               |
| PATCH  | `/api/v1/manager/products/:id`             | Store Manager | Edit an own product                           |
| DELETE | `/api/v1/manager/products/:id`             | Store Manager | Delete an own product (and its images)        |
| POST   | `/api/v1/uploads/image`                    | Admin/Manager | Upload one image (`multipart`, field `image`) |

Product list query: `search`, `category`, `store`, `minPrice`, `maxPrice`,
`availability` (`in_stock`, `low_stock`, `out_of_stock`, `available`), `inStock`, `discounted`,
`featured`, `sort`, `page`, `limit`.

## Data Model

`User`, `Session`, `Store`, `Category`, `Product`, `Cart`, `Order`, `Payment` (see
`src/app/modules/*/*.model.ts`). Unique constraints are enforced by indexes: email, Google ID,
store slug, one store per manager, case-insensitive category name, product slug per store, one
cart per user, order number and payment transaction ID. Sessions expire automatically (TTL index).

## Environment Variables (names only)

- App: `NODE_ENV`, `PORT`, `CLIENT_URL`, `TRUST_PROXY`
- DNS (optional): `DNS_SERVERS`
- Database: `MONGODB_URI`
- Auth: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`,
  `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `COOKIE_DOMAIN`, `BCRYPT_SALT_ROUNDS`,
  `PASSWORD_RESET_EXPIRES_MINUTES`
- Rate limits: `API_RATE_LIMIT_WINDOW_MINUTES`, `API_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`
- Admin seed: `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- Google OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
  (uploads return 503 until all three are set)
- Demo seed (optional, local only): `DEMO_MANAGER_PASSWORD`
- SSLCommerz: `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE`,
  `SSLCOMMERZ_SUCCESS_URL`, `SSLCOMMERZ_FAIL_URL`, `SSLCOMMERZ_CANCEL_URL`, `SSLCOMMERZ_IPN_URL`
- Stripe Test Mode (server only): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY`
- Gemini: `GEMINI_API_KEY`, `GEMINI_MODEL`

## npm Packages

Runtime: `express`, `mongoose`, `zod`, `jsonwebtoken`, `bcryptjs`, `google-auth-library`,
`cookie-parser`, `cors`, `helmet`, `express-rate-limit`, `morgan`, `nodemailer`, `dotenv`,
`cloudinary`, `multer`, `stripe`.
Development: `typescript`, `tsx`, `eslint`, `typescript-eslint`, `prettier`, `vitest`,
`supertest`, `mongodb-memory-server`, `@types/multer`.

## Repository

- Client: (to be linked)
- Server: this repository

## Live API

- To be added after deployment.
