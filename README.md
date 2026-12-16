# SchoolFlow backend (Phase 2)
 
Node.js + Express + MongoDB API for the SchoolFlow multi-school SaaS.

## Requirements
- Node.js 20+ recommended
- MongoDB local service or MongoDB Atlas cluster

## Setup
```bash
npm install
cp .env.example .env
```
Edit `.env`. Set a unique random `JWT_SECRET` (at least 32 characters), your MongoDB URI, and a strong Super Admin password.

Create the initial Super Admin:
```bash
npm run seed:admin
```
Start the API:
```bash
npm run dev
```
Health check: `http://localhost:5000/api/v1/health`

## Authentication
The API uses an HttpOnly session cookie. The browser JavaScript cannot read the JWT. Configure the React Axios client with `withCredentials: true`. The API CORS origin must exactly match the frontend origin.

- `POST /api/v1/auth/super-admin/login` — `{ "email": "...", "password": "..." }`
- `POST /api/v1/auth/school/login` — `{ "email": "...", "password": "..." }`
- `GET /api/v1/auth/me`
- `POST /api/v1/auth/logout`

## Super Admin APIs
All require a valid Super Admin session.

- `GET /api/v1/schools?search=&status=&page=1&limit=20`
- `POST /api/v1/schools`
- `GET /api/v1/schools/:id`
- `PATCH /api/v1/schools/:id` — update school details and optionally `adminName`, `adminEmail`, or `adminPassword` (10+ characters); passwords are never returned, and a blank password leaves the current one unchanged
- `PATCH /api/v1/schools/:id/status` — `{ "status": "ACTIVE" | "PENDING" | "SUSPENDED" }`
- `GET /api/v1/modules`
- `POST /api/v1/modules` — `{ "key": "LIBRARY", "name": "Library" }`
- `PATCH /api/v1/modules/:id` — update the name or `{ "isActive": false }`
- `PUT /api/v1/modules/:id/screens` — replace the module's screen list, e.g. `{ "screens": [{ "key": "CATALOG", "name": "Catalog", "isActive": true }] }`
- `DELETE /api/v1/modules/:id` — remove the module and its plan, subscription and role assignments
- `GET /api/v1/plans`
- `POST /api/v1/plans`
- `PATCH /api/v1/plans/:id`
- `GET /api/v1/subscriptions`
- `POST /api/v1/subscriptions/assign`
- `GET /api/v1/branches?schoolId=...`
- `POST /api/v1/branches`

Module keys are immutable after creation. Inactive modules are hidden from role setup and cannot be granted by plans or school subscriptions; existing assignments remain stored so they take effect again if the module is reactivated.
Active module screens appear as child navigation items for subscribed schools and are shown under their module in User Roles. Super Admins can configure screen fields (text, number, date, textarea, select, checkbox, and radio) and reorder them. Configured fields render on the screen, but custom-screen record submission and storage are not enabled. Duplicate screen keys and names, and duplicate field names within a screen, are rejected.

School notification read state can be updated with `PATCH /api/v1/school/notifications/:id/read`. The authenticated user can only mark a notice read if it is available to their school, branch and role.

Transport routes can bill monthly or by term. Monthly invoice requests use `{ "billingType": "MONTHLY", "month": "2026-12" }`; term requests use `{ "billingType": "TERM", "term": "TERM_1" }` (or `TERM_2` / `TERM_3`). Route records store the relevant monthly or per-term fee.

### Create school request example
```json
{
  "name": "Green Valley Public School",
  "code": "GVPS",
  "email": "office@greenvalley.edu",
  "city": "Chennai",
  "state": "Tamil Nadu",
  "adminName": "School Administrator",
  "adminEmail": "admin@greenvalley.edu",
  "adminPassword": "Use-A-Strong-Unique-Password",
  "planId": "MONGODB_PLAN_OBJECT_ID",
  "branchName": "Green Valley - Main Branch",
  "branchCode": "GVPS-MAIN"
}
```
Creating a school also creates its first branch, school admin account, and an active subscription using the selected plan's billing cycle. Keep the admin password secure and deliver it to the school through a secure onboarding process; never return it in the API response.

## Multi-tenant security design
- School operational users carry `schoolId`; branch-scoped users also carry `branchId`.
- School Admin cannot create branches for another school.
- Super Admin-only school, plan and subscription endpoints are role protected.
- Resolve tenant identity from the authenticated server-side user. Do not accept `schoolId` from arbitrary client input for normal school data endpoints.
- Every future school data query must include the authenticated user's `schoolId`; branch-specific queries must also enforce `branchId` as appropriate.
- Add subscription entitlement middleware to all future module endpoints before production.
  

## Important limitations / next tasks
This is the initial API foundation, not a complete production system. It currently does not include password reset, email verification, CSRF token flow, audit logging, payment gateway/webhooks, automated subscription expiry jobs, or all school module APIs. Before public deployment, add these, test security thoroughly, and use HTTPS. The school onboarding flow creates multiple related documents with compensating cleanup; for stronger atomic guarantees use a MongoDB replica set and transactions.

## Deploying to Cloudflare Workers
The Express app runs on Workers through `src/worker.js` (Cloudflare's `httpServerHandler`). `src/server.js` is still used for local `npm run dev`.

1. In MongoDB Atlas → Network Access, allow `0.0.0.0/0` (Workers have no fixed IP).
2. In Cloudflare → Workers & Pages → `school-backend` → Settings → Variables and Secrets, add **secrets**:
   - `MONGODB_URI`
   - `JWT_SECRET` (random, 32+ characters)
3. Non-secret settings (`NODE_ENV`, `CLIENT_ORIGIN`, `JWT_EXPIRES_IN`, `COOKIE_NAME`) are in `wrangler.jsonc`.
   `CLIENT_ORIGIN` accepts several origins separated by commas.
4. Build settings: Build command empty, Deploy command `npx wrangler deploy`, Root directory `/`.
5. Push to `main`. Check `https://school-backend.<your-subdomain>.workers.dev/api/v1/health`.

Local Workers test: create `.dev.vars` with `MONGODB_URI=...` and `JWT_SECRET=...`, then `npm run cf:dev`.
Never commit `.env` or `.dev.vars`..
