# 3. Cloud services used

The PoC uses five cloud services from two providers (multi-cloud):

| # | Service | Provider | Role in the PoC |
|---|---|---|---|
| 1 | Supabase Auth | Supabase | Accounts, passwords, MFA (TOTP), sessions and JWTs |
| 2 | Supabase Database (Postgres + Data API) | Supabase | Data, Row Level Security, business rules, REST/RPC API |
| 3 | Supabase Edge Functions | Supabase | Server-side code that needs secrets: issuing codes, deleting accounts |
| 4 | Cloudflare Pages | Cloudflare | Hosting of the static frontend, security headers, TLS |
| 5 | Cloudflare Turnstile | Cloudflare | Bot protection for sign-up and sign-in |

GitHub (repository and Actions CI) is a supporting service for checks only. It never deploys and holds no cloud
secrets.

Costs per service are in [doc 04](04-costs.md). The concrete configuration is in [doc 05](05-configuration.md).

## 3.1 Supabase Auth

**Description.** A managed authentication server, based on the open-source GoTrue. It supports email/password
sign-up and sign-in, TOTP multi-factor authentication, captcha integration and rate limits. It issues short-lived
JSON Web Tokens and refresh tokens. The JWT carries the user id (`sub`), the role, `app_metadata`, the authenticator
assurance level (`aal1` or `aal2`) and the authentication methods used (`amr`). Postgres reads these claims through
`auth.uid()` and `auth.jwt()`.

**Used for:**

- Sign-up and sign-in with a password policy (at least 12 characters, upper and lower case, digit) and a Turnstile
  token
- TOTP MFA for admins (step-up to `aal2`)
- 15-minute access tokens with refresh-token rotation
- The admin role in `app_metadata`
- Re-authentication check for account deletion (`amr` timestamp)

**Why selected:**

- Authentication is security-critical and hard to build correctly. A maintained, widely used implementation
  (password hashing, token handling, MFA, rate limits) is safer than our own.
- It is integrated with the database. The same JWT authorises every database request, so no second identity
  system has to be kept in sync.
- `app_metadata` can only be written server-side. That makes it a safe place for roles; `user_metadata` is
  user-editable and is never used for authorization (test SEC-31).

**Alternatives:** AWS Cognito, Auth0, Firebase Auth, Keycloak (self-hosted). They are comparable in features, but each
would need a separate integration so the database trusts its tokens. Keycloak would also mean running and patching
our own server.

## 3.2 Supabase Database (Postgres + Data API)

**Description.** A dedicated Postgres 17 database per project. PostgREST in front of it turns HTTP requests into SQL,
both table access and calls to functions (RPC). Each request runs as the Postgres role named in the JWT (`anon` or
`authenticated`). Grants and Row Level Security policies therefore decide, per row and per column, what a request may
see or change.

**Used for:**

- All application data (doc 01, § 1.2)
- RLS policies on every table
- Column-level grants
- Business rules as functions: search, booking with the two-car rule, cancellation, verification, admin reports
- Constraints: an exclusion constraint against double booking, unique phone numbers, allow-lists
- Rate-limit counters and the audit log

**Why selected:**

- **Authorization next to the data.** RLS holds for every access path. A forgotten check in a frontend or function
  cannot leak another user's rows (tests SEC-01 to SEC-05).
- **Correctness under concurrency.** Transactions, row locks and an exclusion constraint make the two-car rule and
  the no-double-booking rule race-safe. A NoSQL store would make this much harder (tests SEC-12, SEC-13).
- **Policies as code.** SQL migrations are versioned and reviewable. The Supabase Security Advisor checks the result
  (it runs in CI).
- **Risk acknowledged:** the public anon key plus an auto-generated API means any missing policy is directly
  exploitable. Mitigations:
  - Default deny: RLS on, `revoke all`, no automatic exposure of new tables
  - Tests per table and per function (SEC-02, SEC-07, SEC-08)
  - The Security Advisor in CI

**Alternatives:** Firebase Firestore with security rules (no SQL transactions across documents for the two-car rule,
weaker constraints), AWS RDS + API Gateway + Lambda (authorization in application code, many components), a
self-hosted Postgres (operations burden).

## 3.3 Supabase Edge Functions

**Description.** Serverless TypeScript functions on the Deno runtime, deployed close to the project. The platform can
require a valid user JWT before the function runs (`verify_jwt`). Secrets come from environment variables that are
set with `supabase secrets set`.

**Used for:**

- **`send-code`:**
  - Validates input with zod and normalises phone numbers with libphonenumber.
  - Calls `issue_verification_code()`, which only the service role may execute.
  - "Delivers" the code into the mock inbox. In production it would call an SMS or email provider with an API key
    that must never reach the browser.
- **`delete-account`:**
  - Deletes the caller's own Auth account through the Auth admin API, which needs the service role.
  - Checks the confirmation text and a recent sign-in (≤ 10 minutes), and refuses admin accounts.

**Why selected:**

- Some tasks need a secret, and a secret must not be in the browser or in the database. Edge Functions keep the
  service role key and provider keys server-side.
- They run in the same project, so there is no extra provider and no extra secret distribution.
- Least privilege: the service role has no table privileges in this project except two `INSERT` grants (`mock_inbox`,
  `audit_log`) and `EXECUTE` on `issue_verification_code`. It is never used where the user's own JWT is enough. For
  example, bookings use the user's JWT, not the service role.

**Alternatives:** AWS Lambda, Cloudflare Workers, Vercel Functions. All would work, but the service role key would
have to be shared with another provider, which increases exposure.

## 3.4 Cloudflare Pages

**Description.** Static site hosting on Cloudflare's global edge network. It provides automatic TLS certificates,
HTTP/2 and HTTP/3, immutable deployments with rollback, and custom response headers from a `_headers` file.

**Used for:** serving the built React SPA (`src/web/dist`). The headers are generated at build time from
`vite.config.ts`:

- strict Content-Security-Policy without `unsafe-inline`
- HSTS
- `X-Content-Type-Options`
- `Referrer-Policy`
- `Permissions-Policy`
- `frame-ancestors 'none'`
- COOP

**Why selected:**

- A static site has no server to patch and no server-side code that could be attacked.
- Custom security headers are required for a strong CSP and clickjacking protection. GitHub Pages cannot set them,
  and Supabase cannot serve HTML pages (see `history/decisions.md`).
- A free plan with unlimited static requests and bandwidth, and built-in DDoS protection.
- The same provider as Turnstile: one account, small setup.

**Alternatives:** Vercel, Netlify (equivalent features), GitHub Pages (no custom headers), AWS S3 + CloudFront
(more configuration: bucket policies, OAC, response-headers policy).

## 3.5 Cloudflare Turnstile

**Description.** A CAPTCHA alternative. A browser widget runs non-interactive challenges and returns a single-use
token. The server checks the token with Cloudflare's `siteverify` API using a secret key. Supabase Auth supports
Turnstile natively: with captcha enabled, Auth rejects sign-up and sign-in requests that lack a valid token.

**Used for:** protecting sign-up and sign-in against automated account creation, credential stuffing and enumeration
attempts (test SEC-46). The token is checked by Supabase Auth, not in the browser.

**Why selected:**

- Bot protection on account creation is required: free, mock-verified accounts could otherwise be mass-created to
  hoard the inventory.
- Privacy-friendly: no image puzzles, no ad tracking.
- Free for unlimited challenges, and integrated in Supabase Auth without our own code.

**Alternatives:** Google reCAPTCHA (privacy concerns, quotas), hCaptcha (also supported by Supabase), no captcha (only
IP rate limits, which are easy to rotate).

## 3.6 Supporting: GitHub (repository and Actions)

**Description.** Source hosting (public repository) and CI runners.

**Used for:** checks only. Job permissions are `contents: read`, and the workflow holds no cloud secrets. CI runs:

- build and typecheck
- `npm audit`
- gitleaks secret scan
- the Supabase Security Advisor and all security tests, against a throwaway local Supabase stack

**Why:** it gives security evidence on every change without giving CI access to any cloud environment
(doc 02, § 2.3).

## 3.7 Shared responsibility

| Layer | Provider is responsible | We are responsible |
|---|---|---|
| Infrastructure, OS, network, DDoS | Supabase / Cloudflare | – |
| TLS termination, certificates | Supabase / Cloudflare | HSTS header, no mixed content (CSP `upgrade-insecure-requests`) |
| Postgres patching, backups (paid plans) | Supabase | Choosing a plan with backups for production |
| Auth implementation (hashing, tokens, MFA) | Supabase | Password policy, captcha, JWT expiry, MFA enforcement for admins |
| Data API | Supabase | **RLS policies, grants, function security** (the main attack surface) |
| Edge runtime | Supabase | Function code, input validation, secrets handling |
| Frontend delivery | Cloudflare | Security headers, CSP, no secrets in the bundle |
| Bot detection | Cloudflare | Turnstile widget scope, secret in Auth config |
