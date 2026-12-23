# GreenBasket Server

Backend API for **GreenBasket – Smart Grocery Marketplace & Delivery System** (Assignment 10, Category 07).

## Purpose

REST API for GreenBasket: customers order groceries from local stores, store managers run their
store's products and orders, and administrators oversee the platform.

**Current status:** authentication, roles, the catalog, cart, checkout, orders, Stripe Test Mode and
Cash on Delivery, Cloudinary image uploads, the AI Grocery Assistant, the admin / store-manager
dashboards and order management by store managers are implemented. Google sign-in and
password-reset email delivery are implemented in code but require production
credentials/configuration. See [Current production limitations](#current-production-limitations).

## Tech Stack

- Node.js 20+, Express 5, TypeScript (strict)
- MongoDB Atlas + Mongoose 9
- Zod 4 (environment and request validation)
- Custom JWT auth (jsonwebtoken) + Google Identity Services (google-auth-library)
- Vitest + Supertest + mongodb-memory-server (tests)

## Architecture

```
src/
  server.ts            starts HTTP, connects MongoDB, shuts down cleanly
  app.ts               Express app: security middleware, routes, 404 and error handlers
  config/              Zod-validated environment, MongoDB connection, DNS
  app/routes/          mounts every module under /api/v1
  app/middlewares/     auth (requireUser + role guard), validateRequest, rate limits, errors
  app/modules/<name>/  model, validation, service, controller, route per feature
  scripts/             seed:admin, seed:demo, index sync, Stripe test server
tests/                 Vitest + Supertest against an in-memory MongoDB
```

- **Request flow:** route → rate limit → `requireUser` (session + role from the database) →
  `validateRequest` (Zod, unknown fields rejected) → controller → service → Mongoose. Responses go
  through one helper, errors through one `AppError` handler, so every reply has the same shape.
- **Role routers:** `/api/v1/admin/*`, `/api/v1/manager/*` and `/api/v1/customer/*` each check the
  role once at the router, so a module cannot forget the check. A manager's store always comes from
  the session, never from the request.
- **Money and stock** are decided on the server only: prices, discounts, delivery charge and totals
  are recalculated at checkout, and stock is reserved with conditional updates so two buyers cannot
  take the last unit.

## Authentication, roles and security

- **Auth:** register, login, logout, logout from all devices, refresh-token rotation, change
  password, password reset flow and Google sign-in. Google sign-in is optional: it requires
  configured OAuth credentials and is not enabled in the current production environment.
- **Password reset email:** the reset endpoint is present, but email delivery requires SMTP
  configuration. Without SMTP settings, the API reports that email delivery is unavailable.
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

## Stores, categories and product catalog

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
- **Image upload (Cloudinary):** see [Image Uploads](#image-uploads-cloudinary).

## Image Uploads (Cloudinary)

- Uploads go browser → this API → Cloudinary. The API key and secret stay on the server.
- Only administrators and Store Managers with an active store can upload: one file, at most 5 MB,
  JPEG/PNG/WebP/AVIF checked by MIME type **and** by the file's own bytes, with its own rate limit.
  Files are held in memory only and never written to disk.
- A manager's images are stored in `greenbasket/stores/<storeId>`, an administrator's in
  `greenbasket/platform`. A store cannot use an image uploaded by another store.
- The secure URL and the Cloudinary public ID are saved in MongoDB (`imageAssets` on products,
  `imagePublicId` on categories, `logoPublicId` / `coverImagePublicId` on stores). The public ID is
  always derived on the server and never accepted from a client.
- Replacing an image or deleting its record deletes the old file from Cloudinary, unless another
  product, category, store or past order still shows it. `POST /uploads/discard` removes an upload
  that was never saved.
- Without the three `CLOUDINARY_*` variables uploads answer `503 UPLOADS_NOT_CONFIGURED`.
- In production, uploaded images are stored in Cloudinary and served from its secure URLs. A
  direct public image URL can still be entered instead of uploading a file.

## AI Grocery Assistant (Gemini)

`POST /api/v1/customer/assistant/chat` takes `{ message, history? }` (message up to 500 characters, up
to 10 earlier messages) and returns `{ reply, products, shoppingList, remainingMessages }`.

- **Grounded in the real catalog.** The server selects up to 80 currently visible products related
  to the question, including same-category alternatives, and gives the model short references to
  them. The model can recommend only by reference: unknown references are dropped, and every
  product in the response is read again from MongoDB, so price and stock are never the model's words.
  Amounts of money in the text that match neither a catalog price nor a number the customer
  typed are removed.
- The free-text part of an answer is still written by a language model and can be imperfect; the
  product cards are the authoritative part.
- **Limits:** customers only, `AI_RATE_LIMIT_MAX` messages per customer per window, 25-second
  timeout, capped output. No chat history is stored.
- **Failures** are answered with safe messages: `503 ASSISTANT_NOT_CONFIGURED` without a key, `503
ASSISTANT_UNAVAILABLE` for a rejected key or retired model, `429`, `502` and `504`. The key is sent to
  Google in a header and is never logged or returned.

## Dashboards

- **Administrator:** platform totals, order and payment status breakdowns, revenue, recent orders and
  transactions, plus searchable, paginated lists of orders, transactions, products and managers.
- **Store Manager:** the same figures for their own store only; the store comes from the session.
- **Customer:** counts of their own orders by status (pending, delivered, cancelled) and recent
  orders, over every order they placed.
- **Revenue** counts only payments this server marked `paid` after verification and that have no
  refund attached. Unpaid, failed, cancelled and refunded payments are excluded, and currencies are
  reported separately. Days are calendar days in Asia/Dhaka.
- Order and payment lists show the customer's name only, never their phone number, address or email.
- **How the figures are computed:** every number comes from MongoDB aggregation pipelines run
  in parallel, never from documents loaded into memory. `$group` counts users by role and status,
  stores, categories and products; orders and payments are grouped by status; revenue sums paid,
  unrefunded payments per currency; the daily chart groups by `$dateToString` in the Asia/Dhaka
  time zone. The manager and customer views run the same pipelines with a `$match` on their store
  or customer id first, so they can never include another store's or customer's data.

## Order management (Store Manager)

- A manager sees and changes orders of their own store only. The store comes from the session, and
  another store's order answers 404. A manager of an inactive store can read orders but not change
  them.
- **Status flow:** `pending → confirmed → processing → out_for_delivery → delivered`, with an optional
  `ready_for_delivery` step after `processing`. Steps cannot be skipped or reversed. Every change is
  one conditional update, so a simultaneous cancellation, payment event or double click applies once.
- **Cancelling** follows the customer rules: until delivery starts and only while unpaid. Reserved
  stock is returned once, an open Stripe Checkout page is closed, and an optional reason is shown
  to the customer.
- **Cash on Delivery:** delivering an order does not mark it paid. `collect-payment` is accepted only
  for a delivered, unpaid COD order; it records `paidAt` and the manager (`collectedBy`) on the
  payment, keeps its transaction ID, and from then on the amount counts as revenue.
- **Online payments** change only through their verified gateway events. Managers cannot mark them
  paid, and an unpaid online order cannot be confirmed or prepared.

## Payments (COD, SSLCommerz, Stripe Test Mode)

Cash on Delivery is enabled in the current production environment. Stripe is enabled in Test
Mode for testing online checkout; it is not configured for live customer payments. SSLCommerz
integration code is present, but the gateway is currently disabled in production because its
credentials/configuration are unavailable. The checkout displays only payment methods that are
currently configured and available.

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

## Rate limits

- **Who is counted:** general API traffic per signed-in account (from a valid access token),
  otherwise per visitor IP. Credential endpoints (login, register, password reset) count failed
  attempts per visitor IP. The assistant counts per customer. Limits answer `429 RATE_LIMITED`
  with a friendly message.
- **Visitor IP behind the client's proxy:** the client app forwards `/api/v1` from its own servers,
  so the platform reports the proxy's address for every visitor. The client sends the visitor's
  IP in `x-gb-visitor-ip` with an HMAC-SHA256 signature (`x-gb-visitor-signature`) made with
  `VISITOR_IP_SECRET`. The API uses that IP only when the signature is valid and under five
  minutes old. Otherwise it uses the address from the connection and the trusted platform proxy
  (`TRUST_PROXY`). Unsigned or forged headers, extra `X-Forwarded-For` entries and made-up or
  expired tokens never open a new budget. IPv6 addresses count per /56 network.

## Health Check

`GET /api/v1/health` is public and never cached. It answers `200` with the service name, API version,
uptime and the database connection state (`data.db`), so a hosting platform can use it as its health
check and a reviewer can see whether MongoDB is connected.

## Deployment

1. Create a MongoDB Atlas database for production. Serverless hosts have no fixed outbound IPs, so
   the Atlas network access list must allow them (for example `0.0.0.0/0` with a strong password).
2. **Vercel (used for the live API):** import this repository as a project. `vercel.json` routes every
   request to the serverless entry `api/index.ts`, which reuses `createApp()` and one MongoDB
   connection per warm instance. **Any long-lived Node host** (Render, Railway): build
   `npm ci && npm run build`, start `npm run start`, Node 20 or newer.
3. Set the environment variables listed below on the host, with `NODE_ENV=production`,
   `COOKIE_SECURE=true`, `TRUST_PROXY=1` and the deployed client URL in `CLIENT_URL`. The client
   forwards `/api/v1` through its own origin, so the auth cookies are first-party and
   `COOKIE_SAME_SITE=lax` works. Set `VISITOR_IP_SECRET` to a random value of at least 32
   characters (stored as a sensitive variable) and give the client deployment the **same** value,
   so per-visitor rate limits work behind the client's proxy (see [Rate limits](#rate-limits)).
4. Run `npm run seed:admin` once with the production `ADMIN_*` values, then `npm run db:sync-indexes`.
   Do not run `seed:demo` in production (it refuses to).
5. Check `/api/v1/health` after each deploy (`data.db` must be `connected`). On a long-lived host,
   set it as the health check path. On serverless hosts the in-memory rate limits count per instance.
6. Integrations: add `GEMINI_API_KEY` and the three `CLOUDINARY_*` values. Google sign-in is
   optional: to enable it, set `GOOGLE_CLIENT_ID` (and the client's `NEXT_PUBLIC_GOOGLE_CLIENT_ID`)
   and add the client's production URL to the OAuth client's authorised JavaScript origins. For
   Stripe, add a test-mode webhook endpoint `https://<api-host>/api/v1/payments/stripe/webhook` and
   copy its signing secret into `STRIPE_WEBHOOK_SECRET`. Live keys are rejected by design.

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

### Catalog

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
| POST   | `/api/v1/uploads/discard`                  | Admin/Manager | Delete an upload that was never saved         |

Product list query: `search`, `category`, `store`, `minPrice`, `maxPrice`,
`availability` (`in_stock`, `low_stock`, `out_of_stock`, `available`), `inStock`, `discounted`,
`featured`, `sort`, `page`, `limit`.

`GET /api/v1/admin/categories` returns every category, or one page when `page` is given.

### Dashboards and assistant

| Method | Path                                         | Access        | Description                                        |
| ------ | -------------------------------------------- | ------------- | -------------------------------------------------- |
| GET    | `/api/v1/admin/overview`                     | Admin         | Platform totals, revenue, breakdowns, recent sales |
| GET    | `/api/v1/admin/orders`                       | Admin         | All orders (search, status, payment, store)        |
| GET    | `/api/v1/admin/transactions`                 | Admin         | All payments (search, status, method, store)       |
| GET    | `/api/v1/admin/products`                     | Admin         | Every store's products, including hidden ones      |
| GET    | `/api/v1/admin/managers`                     | Admin         | Store Managers with their store                    |
| PATCH  | `/api/v1/admin/managers/:id/status`          | Admin         | Activate or deactivate a Store Manager             |
| GET    | `/api/v1/manager/overview`                   | Store Manager | Own store's totals, revenue and recent sales       |
| GET    | `/api/v1/manager/orders`                     | Store Manager | Own store's orders (search, status, payment)       |
| GET    | `/api/v1/manager/orders/:id`                 | Store Manager | One own order with delivery details and next steps |
| PATCH  | `/api/v1/manager/orders/:id/status`          | Store Manager | Next status, or cancel with an optional `reason`   |
| POST   | `/api/v1/manager/orders/:id/collect-payment` | Store Manager | Record received cash of a delivered COD order      |
| GET    | `/api/v1/customer/overview`                  | Customer      | Own order counts by status and recent orders       |
| GET    | `/api/v1/customer/assistant/status`          | Customer      | Whether the assistant is available, and its limits |
| POST   | `/api/v1/customer/assistant/chat`            | Customer      | Ask the Grocery Assistant                          |

## Data Model

`User`, `Session`, `Store`, `Category`, `Product`, `Cart`, `Order`, `Payment` (see
`src/app/modules/*/*.model.ts`). Unique constraints are enforced by indexes: email, Google ID,
store slug, one store per manager, case-insensitive category name, product slug per store, one
cart per user, order number and payment transaction ID. Sessions expire automatically (TTL index).

## Environment Variables (names only)

- App: `NODE_ENV`, `PORT`, `CLIENT_URL`, `TRUST_PROXY`, `VISITOR_IP_SECRET` (shared with the client)
- DNS (optional): `DNS_SERVERS`
- Database: `MONGODB_URI`
- Auth: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`,
  `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `COOKIE_DOMAIN`, `BCRYPT_SALT_ROUNDS`,
  `PASSWORD_RESET_EXPIRES_MINUTES`
- Rate limits: `API_RATE_LIMIT_WINDOW_MINUTES`, `API_RATE_LIMIT_MAX`, `AUTH_RATE_LIMIT_MAX`
- Admin seed: `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
- Google OAuth (optional; required only to enable Google sign-in): `GOOGLE_CLIENT_ID`,
  `GOOGLE_CLIENT_SECRET`
- Email (required for password-reset email delivery): `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
  `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
  (uploads return 503 until all three are set)
- Demo seed (optional, local only): `DEMO_MANAGER_PASSWORD`
- SSLCommerz: `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE`,
  `SSLCOMMERZ_SUCCESS_URL`, `SSLCOMMERZ_FAIL_URL`, `SSLCOMMERZ_CANCEL_URL`, `SSLCOMMERZ_IPN_URL`
- Stripe Test Mode (server only): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CURRENCY`
- Gemini: `GEMINI_API_KEY`, `GEMINI_MODEL` (default `gemini-3.5-flash-lite`), `AI_RATE_LIMIT_MAX` (the
  assistant returns 503 without a key)

## npm Packages

Runtime: `express`, `mongoose`, `zod`, `jsonwebtoken`, `bcryptjs`, `google-auth-library`,
`cookie-parser`, `cors`, `helmet`, `express-rate-limit`, `morgan`, `nodemailer`, `dotenv`,
`cloudinary`, `multer`, `stripe`.
Development: `typescript`, `tsx`, `eslint`, `typescript-eslint`, `prettier`, `vitest`,
`supertest`, `mongodb-memory-server`, `@types/multer`.

## Current production limitations

- **Google sign-in:** optional. Implemented in the application, but unavailable until production
  OAuth credentials are configured.
- **Password-reset email:** the reset flow is present, but sending reset emails requires SMTP
  credentials, which are not configured in the current environment.
- **Payments:** Cash on Delivery is enabled. Stripe is in Test Mode only and must not be used for
  real payments. SSLCommerz is currently disabled in production.

## Repository

- Client: https://github.com/tahmina-tanni/GreenBasket-Client
- Server: https://github.com/tahmina-tanni/GreenBasket-Server

## Live API

- Live API: https://greenbasket-server-gamma.vercel.app (health check:
  https://greenbasket-server-gamma.vercel.app/api/v1/health)
- Live site: https://greenbasket-client-delta.vercel.app
