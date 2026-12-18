# GreenBasket Server

Backend API for **GreenBasket – Smart Grocery Marketplace & Delivery System** (Assignment 10, Category 07).

## Purpose

This service provides the REST API for GreenBasket, including:

- Authentication and role-based authorization (planned)
- Store, category, and product management (planned)
- Cart, checkout, orders, and payment processing (planned)
- Admin/manager/customer dashboard analytics (planned)
- Gemini-powered grocery assistant (planned)

> Phase 1 foundation only: project setup, environment validation, MongoDB connection architecture, and health check endpoint.

## Tech Stack

- Node.js
- Express.js
- TypeScript
- MongoDB Atlas + Mongoose
- Zod (environment validation)
- JWT + Google OAuth (planned)
- SSLCommerz + COD support (planned)
- Cloudinary (planned image uploads)
- Google Gemini API (planned)

## Getting Started

### Prerequisites

- Node.js 20+
- npm
- MongoDB Atlas connection string (or local MongoDB for development)

### Installation

```bash
npm install
```

### Environment Variables

Copy `.env.example` to `.env` and set real values:

```bash
cp .env.example .env
```

See `.env.example` for the full list. **Never commit real secrets.**

### Run in Development

```bash
npm run dev
```

### Build

```bash
npm run build
```

### Start Production Build

```bash
npm run start
```

## Scripts

- `npm run dev` - Start dev server with TSX watch
- `npm run build` - Compile TypeScript to `dist/`
- `npm run start` - Run compiled server
- `npm run lint` - Run ESLint
- `npm run typecheck` - Run TypeScript type checks
- `npm run format` - Format with Prettier
- `npm run format:check` - Check formatting

## API (Phase 1)

- `GET /` - API welcome message
- `GET /api/v1/health` - Health check (service + DB status)

## Environment Variables (names only)

- App: `NODE_ENV`, `PORT`, `CLIENT_URL`
- DNS (optional): `DNS_SERVERS` (comma-separated; leave unset to preserve system default DNS)
- Database: `MONGODB_URI`
- Auth: `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `JWT_ACCESS_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `COOKIE_SECURE`, `COOKIE_SAME_SITE`, `COOKIE_DOMAIN`
- Google OAuth: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- Cloudinary: `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- SSLCommerz: `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE`, `SSLCOMMERZ_SUCCESS_URL`, `SSLCOMMERZ_FAIL_URL`, `SSLCOMMERZ_CANCEL_URL`, `SSLCOMMERZ_IPN_URL`
- Gemini: `GEMINI_API_KEY`, `GEMINI_MODEL`

## Repository

- Client: (to be linked)
- Server: this repository

## Live API

- To be added after deployment.
